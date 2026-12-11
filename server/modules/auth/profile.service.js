import { config } from '../../config/index.js';
import { withTransaction, isDuplicate } from '../../db/pool.js';
import { ValidationError } from '../../shared/errors.js';
import { check, rules, text } from '../../shared/validate.js';
import * as userModel from './user.model.js';
import * as clientModel from '../clients/client.model.js';
import * as auditService from '../audit/audit.service.js';
import * as notificationService from '../notifications/notification.service.js';
import { hashPassword, verifyPassword } from './auth.service.js';
import { isClient } from '../../shared/roles.js';

// Личный кабинет - просмотр своих данных, смена контактов, логина и пароля.
// Всё, что касается входа, подтверждается текущим паролем и попадает в журнал аудита.

/**
 * Данные личного кабинета - учётная запись, анкета клиента (без паспорта и идентификационного номера),
 * состояние защиты и последние входы.
 * @param {import('./user.model.js').UserRow & {id:number}} user
 */
export async function view(user) {
  const client = isClient(user) ? await clientModel.findByUserId(user.id) : null;
  return {
    account: {
      login: user.login,
      roleCode: user.role_code,
      roleName: user.role_name,
      createdAt: await userModel.createdAt(user.id),
      lastLoginAt: user.last_login_at,
      totpEnabled: Boolean(user.totp_enabled),
      notifyEmail: Boolean(user.notify_email)
    },
    client: client && {
      lastName: client.last_name,
      firstName: client.first_name,
      patronymic: client.patronymic,
      birthDate: client.birth_date,
      phone: client.phone,
      email: client.email,
      kycStatus: client.kyc_status,
      since: await clientModel.since(client.id)
    },
    logins: await auditService.recentForUser(user.id, ['auth.login'], 5)
  };
}

/**
 * Смена пароля - нужен текущий пароль, новый проверяется по общим правилам и не совпадает со старым.
 * Прежние сессии пользователя на других устройствах завершаются.
 * @param {{id:number}} user
 * @param {{current?:string, password?:string, password2?:string}} form
 * @param {string} [ip]
 * @returns {Promise<number>} новая версия сессий (её получает текущая сессия)
 */
export async function changePassword(user, form, ip) {
  const current = text(form.current);
  const password = text(form.password);
  const errors = check({ current, password }, { current: [rules.required], password: [rules.password] });
  if (!errors.password && password !== text(form.password2)) errors.password2 = 'Пароли не совпадают';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  if (!(await verifyPassword(user.id, current))) {
    await auditService.log({ userId: user.id, action: 'user.password', result: 'failure', ip });
    throw new ValidationError({ current: 'Неверный текущий пароль' });
  }
  if (await verifyPassword(user.id, password)) {
    throw new ValidationError({ password: 'Новый пароль совпадает с текущим' });
  }
  const passwordHash = await hashPassword(password);
  return withTransaction(async (db) => {
    const version = await userModel.setPasswordHash(db, user.id, passwordHash);
    await auditService.log({ userId: user.id, action: 'user.password', ip }, db);
    await notificationService.notify(
      user.id,
      {
        type: 'security',
        title: 'Пароль изменён',
        body: `Если это были не вы, срочно обратитесь в банк по номеру ${config.bankPhone}.`,
        link: '/profile'
      },
      db
    );
    return version;
  });
}

/**
 * Смена контактов клиента - телефон обязателен, почта может быть пустой.
 * @param {number} userId
 * @param {{phone?:string, email?:string}} form
 */
export async function updateContacts(userId, form) {
  const phone = text(form.phone).replace(/[\s()-]/g, '');
  const email = text(form.email).trim();
  const errors = check(
    { phone, email },
    { phone: [rules.required, rules.phone], email: [rules.maxLength(254), rules.email] }
  );
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const client = await clientModel.findByUserId(userId);
  if (!client) throw new ValidationError({ phone: 'Контакты есть только у клиента банка' });
  await withTransaction(async (db) => {
    await clientModel.setContacts(db, client.id, { phone, email: email || null });
    await auditService.log({ userId, action: 'client.contacts', entity: 'client', entityId: client.id }, db);
  });
}

/**
 * Смена логина (имени для входа) - нужен пароль, новый логин проверяется по правилам и должен быть свободен.
 * Сессия держится на id пользователя, поэтому вход не прерывается.
 * @param {{id:number, login:string}} user
 * @param {{login?:string, password?:string}} form
 * @param {string} [ip]
 */
export async function changeLogin(user, form, ip) {
  const login = text(form.login).trim().toLowerCase();
  const password = text(form.password);
  const errors = check({ login, password }, { login: [rules.required, rules.login], password: [rules.required] });
  if (!errors.login && login === user.login) errors.login = 'Это ваш текущий логин';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  if (!(await verifyPassword(user.id, password))) {
    await auditService.log({ userId: user.id, action: 'user.login', result: 'failure', ip });
    throw new ValidationError({ password: 'Неверный пароль' });
  }
  if (await userModel.findByLogin(login)) throw new ValidationError({ login: 'Этот логин уже занят' });
  try {
    await withTransaction(async (db) => {
      await userModel.setLogin(db, user.id, login);
      await auditService.log(
        { userId: user.id, action: 'user.login', ip, details: { from: user.login, to: login } },
        db
      );
      await notificationService.notify(
        user.id,
        {
          type: 'security',
          title: 'Логин изменён',
          body: `Теперь для входа используйте логин ${login}. Если это были не вы, обратитесь в банк по номеру ${config.bankPhone}.`,
          link: '/profile'
        },
        db
      );
    });
  } catch (error) {
    // Логин могли занять между проверкой и записью - тогда срабатывает уникальный индекс в базе.
    if (isDuplicate(error)) throw new ValidationError({ login: 'Этот логин уже занят' });
    throw error;
  }
  return login;
}
