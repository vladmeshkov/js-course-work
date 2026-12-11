// Управление учётными записями - блокировка, сотрудники, роли. Каждое действие пишется в журнал аудита.
import { isDuplicate, withTransaction } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { check, rules, text } from '../../shared/validate.js';
import * as userModel from '../auth/user.model.js';
import * as auditService from '../audit/audit.service.js';
import { hashPassword } from '../auth/auth.service.js';
import { isClient, CLIENT_ROLE } from '../../shared/roles.js';

export const listUsers = (filters) => userModel.search(filters);
export const listRoles = () => userModel.listRoles();

/** Блокировка и разблокировка. Себя заблокировать нельзя. */
export async function setBlocked(adminId, userId, blocked) {
  if (adminId === userId) throw new BusinessError('Нельзя заблокировать собственную учётную запись');
  await withTransaction(async (db) => {
    const user = await userModel.findById(userId, db, { lock: true });
    if (!user) throw new NotFoundError('Пользователь не найден');
    if (blocked) await userModel.setStatus(userId, 'blocked', db);
    else await userModel.unlock(userId, db);
    await auditService.log(
      {
        userId: adminId,
        action: blocked ? 'user.block' : 'user.unblock',
        entity: 'user',
        entityId: userId,
        details: { login: user.login }
      },
      db
    );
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
  if (!role || role.code === CLIENT_ROLE) errors.roleCode = 'Выберите роль сотрудника';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  if (await userModel.findByLogin(values.login)) throw new ValidationError({ login: 'Этот логин уже занят' });
  const passwordHash = await hashPassword(values.password);
  try {
    return await withTransaction(async (db) => {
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
  } catch (error) {
    // два одновременных запроса с одним логином - второй упирается в уникальный индекс
    if (isDuplicate(error)) throw new ValidationError({ login: 'Этот логин уже занят' });
    throw error;
  }
}

/** Смена роли. Свою роль менять нельзя, чтобы не остаться без админа. */
export async function changeRole(adminId, userId, roleCode) {
  if (adminId === userId) throw new BusinessError('Нельзя менять собственную роль');
  const role = (await listRoles()).find((r) => r.code === roleCode);
  if (!role) throw new ValidationError({ roleCode: 'Выберите роль' });
  await withTransaction(async (db) => {
    const user = await userModel.findById(userId, db, { lock: true });
    if (!user) throw new NotFoundError('Пользователь не найден');
    if (isClient(user) !== (roleCode === CLIENT_ROLE))
      throw new BusinessError('Клиента нельзя сделать сотрудником и наоборот');
    if (user.role_code === roleCode) throw new BusinessError('У пользователя уже эта роль');
    await userModel.setRole(userId, roleCode, db);
    await auditService.log(
      {
        userId: adminId,
        action: 'user.role',
        entity: 'user',
        entityId: userId,
        details: { from: user.role_code, to: roleCode }
      },
      db
    );
  });
}

/** Журнал аудита с фильтрами. */
export const auditLog = (filters, page) => auditService.search(filters, page);
