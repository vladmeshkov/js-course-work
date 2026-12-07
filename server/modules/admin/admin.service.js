import { withTransaction } from '../../db/pool.js';
import { AppError, BusinessError, ValidationError } from '../../shared/errors.js';
import { check, rules, text } from '../../shared/validate.js';
import * as userModel from '../auth/user.model.js';
import * as auditService from '../audit/audit.service.js';
import * as auditModel from '../audit/audit.model.js';
import { hashPassword } from '../auth/auth.service.js';

export const listUsers = (filters) => userModel.search(filters);
export const listRoles = () => userModel.listRoles();

/** Блокировка и разблокировка. Себя заблокировать нельзя. */
export async function setBlocked(adminId, userId, blocked) {
  if (adminId === userId) throw new BusinessError('Нельзя заблокировать собственную учётную запись');
  const user = await userModel.findById(userId);
  if (!user) throw new AppError('Пользователь не найден', 404);
  if (blocked) await userModel.setStatus(userId, 'blocked');
  else await userModel.unlock(userId);
  await auditService.log({
    userId: adminId,
    action: blocked ? 'user.block' : 'user.unblock',
    entity: 'user',
    entityId: userId,
    details: { login: user.login }
  });
}

/** Создание учётной записи сотрудника. Клиенты регистрируются сами. */
export async function createStaff(adminId, { login, password, roleCode }) {
  const values = {
    login: text(login).trim().toLowerCase(),
    password: text(password)
  };
  const errors = check(values, { login: [rules.login], password: [rules.password] });
  const role = (await listRoles()).find((r) => r.code === roleCode);
  if (!role || role.code === 'client') errors.roleCode = 'Выберите роль сотрудника';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  if (await userModel.findByLogin(values.login)) throw new ValidationError({ login: 'Этот логин уже занят' });
  const passwordHash = await hashPassword(values.password);
  return withTransaction(async (db) => {
    const id = await userModel.create(db, { login: values.login, passwordHash, roleCode });
    await auditService.log(
      {
        userId: adminId,
        action: 'user.create',
        entity: 'user',
        entityId: id,
        details: { login: values.login, role: roleCode }
      },
      db
    );
    return id;
  });
}

export async function changeRole(adminId, userId, roleCode) {
  if (adminId === userId) throw new BusinessError('Нельзя менять собственную роль');
  const role = (await listRoles()).find((r) => r.code === roleCode);
  if (!role) throw new ValidationError({ roleCode: 'Выберите роль' });
  const user = await userModel.findById(userId);
  if (!user) throw new AppError('Пользователь не найден', 404);
  if ((user.role_code === 'client') !== (roleCode === 'client'))
    throw new BusinessError('Клиента нельзя сделать сотрудником и наоборот');
  if (user.role_code === roleCode) throw new BusinessError('У пользователя уже эта роль');
  await userModel.setRole(userId, roleCode);
  await auditService.log({
    userId: adminId,
    action: 'user.role',
    entity: 'user',
    entityId: userId,
    details: { from: user.role_code, to: roleCode }
  });
}

/** Журнал аудита с фильтрами. */
export const auditLog = (filters, limit = 200) => auditModel.search(filters, limit);
