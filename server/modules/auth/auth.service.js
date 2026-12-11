import bcrypt from 'bcrypt';
import { config } from '../../config/index.js';
import { isDuplicate, withTransaction } from '../../db/pool.js';
import { encrypt, lookupHash } from '../../shared/crypto.js';
import { AppError, ValidationError } from '../../shared/errors.js';
import { check, rules, text } from '../../shared/validate.js';
import * as userModel from './user.model.js';
import * as clientModel from '../clients/client.model.js';
import * as auditService from '../audit/audit.service.js';
import * as notificationService from '../notifications/notification.service.js';
import { isClient } from '../../shared/roles.js';

// Регистрация, вход по паролю и завершение входа.
// Пароли хранятся только как хэш bcrypt, паспорт и идентификационный номер - зашифрованными.

const BCRYPT_ROUNDS = 12;
// Если логина нет, всё равно сравниваем пароль с этим хэшем - тогда по времени ответа не понять, есть ли такой логин.
const DUMMY_HASH = bcrypt.hashSync('dummy-password', BCRYPT_ROUNDS);

const FORM_FIELDS = [
  'lastName',
  'firstName',
  'patronymic',
  'birthDate',
  'phone',
  'email',
  'idNumber',
  'passport',
  'login',
  'password',
  'passwordRepeat'
];

const ID_TAKEN = { idNumber: 'Клиент с таким идентификационным номером уже подавал заявку' };
const LOGIN_TAKEN = { login: 'Этот логин уже занят' };

/** Поля анкеты в едином виде - без лишних пробелов, логин строчными, документы прописными. */
function readForm(form) {
  const f = Object.fromEntries(FORM_FIELDS.map((k) => [k, text(form[k])]));
  return {
    ...f,
    lastName: f.lastName.trim(),
    firstName: f.firstName.trim(),
    patronymic: f.patronymic.trim(),
    email: f.email.trim(),
    login: f.login.trim().toLowerCase(),
    idNumber: f.idNumber.trim().toUpperCase(),
    passport: f.passport.trim().toUpperCase(),
    phone: f.phone.replace(/[\s()-]/g, '')
  };
}

/** Проверка анкеты регистрации, ошибки собираются по всем полям сразу. */
function checkForm(values) {
  const errors = check(values, {
    lastName: [rules.required, rules.personName, rules.maxLength(100)],
    firstName: [rules.required, rules.personName, rules.maxLength(100)],
    patronymic: [rules.personName, rules.maxLength(100)],
    birthDate: [rules.adult],
    phone: [rules.phone],
    email: [rules.email, rules.maxLength(254)],
    password: [rules.password],
    idNumber: [rules.idNumber],
    passport: [rules.passport],
    login: [rules.login]
  });
  if (values.password !== values.passwordRepeat) errors.passwordRepeat = 'Пароли не совпадают';
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/** Логин, идентификационный номер и телефон не должны повторяться у разных клиентов. */
async function ensureUnique(values, idHash) {
  if (await userModel.findByLogin(values.login)) throw new ValidationError(LOGIN_TAKEN);
  if (await clientModel.existsByIdHash(idHash)) throw new ValidationError(ID_TAKEN);
  if (await clientModel.existsByPhone(values.phone)) {
    throw new ValidationError({ phone: 'Этот номер телефона уже указан у другого клиента' });
  }
}

/**
 * Заявка гостя на подключение - создаёт пользователя-клиента и анкету со статусом «подана».
 * Счёт откроется после проверки анкеты операционистом.
 * @param {Record<string, string>} form
 * @param {string} [ip]
 */
export async function register(form, ip) {
  const values = readForm(form);
  checkForm(values);
  const idHash = lookupHash(values.idNumber);
  await ensureUnique(values, idHash);

  const passwordHash = await bcrypt.hash(values.password, BCRYPT_ROUNDS);
  // Две одинаковые анкеты могут прийти одновременно и обе пройти проверку выше.
  // Окончательно решают уникальные индексы в базе - вторая анкета получит ту же понятную ошибку.
  return withTransaction(async (db) => {
    const userId = await userModel.create(db, { login: values.login, passwordHash, roleCode: 'client' });
    const clientId = await clientModel.create(db, {
      userId,
      lastName: values.lastName,
      firstName: values.firstName,
      patronymic: values.patronymic || null,
      birthDate: values.birthDate,
      phone: values.phone,
      email: values.email || null,
      idNumberEnc: encrypt(values.idNumber),
      idNumberHash: idHash,
      passportEnc: encrypt(values.passport)
    });
    await auditService.log({ userId, action: 'client.register', entity: 'client', entityId: clientId, ip }, db);
    return { userId, clientId };
  }).catch((error) => {
    if (!isDuplicate(error)) throw error;
    throw new ValidationError(/id_number_hash/.test(error.sqlMessage) ? ID_TAKEN : LOGIN_TAKEN);
  });
}

/** Учётная запись временно заблокирована после серии неудачных входов. */
const isLockedNow = (user) => Boolean(user.locked_until) && new Date(user.locked_until) > new Date();

/**
 * Проверка логина и пароля с блокировкой после серии неудач.
 * Одинаковое сообщение для неверного логина и пароля, чтобы нельзя было перебирать логины.
 * @returns {Promise<import('./user.model.js').UserRow>}
 */
export async function login(loginName, password, ip) {
  const generic = new AppError('Неверный логин или пароль', 401, 'bad_credentials');
  const name = text(loginName).trim().toLowerCase().slice(0, 64);
  const user = await userModel.findByLogin(name);
  if (!user) {
    await bcrypt.compare(text(password), DUMMY_HASH);
    // В журнал пишем только короткий логин - вдруг человек ввёл пароль не в то поле.
    await auditService.log({ action: 'auth.login', result: 'failure', ip, details: { login: name.slice(0, 32) } });
    throw generic;
  }
  const ok = await bcrypt.compare(text(password), (await userModel.findSecrets(user.id)).password_hash);
  // Пока действует блокировка, ответ одинаковый при любом пароле.
  // Иначе по разнице ответов (401 или 429) перебор паролей продолжался бы и под блокировкой.
  if (isLockedNow(user)) {
    await auditService.log({ userId: user.id, action: 'auth.login', result: 'failure', ip, details: { locked: true } });
    throw new AppError('Слишком много неудачных попыток входа. Повторите позже', 429, 'locked');
  }
  if (!ok) {
    await userModel.registerFailedLogin(user.id, config.login.maxAttempts, config.login.lockMinutes);
    await auditService.log({ userId: user.id, action: 'auth.login', result: 'failure', ip });
    throw generic;
  }
  // Что учётную запись заблокировал администратор, сообщаем только тому, кто знает пароль.
  if (user.status === 'blocked') throw new AppError('Учётная запись заблокирована. Обратитесь в банк', 403, 'blocked');
  // Счётчик неудач сбрасываем только после полного входа (completeLogin), иначе можно перебирать второй фактор.
  await auditService.log({ userId: user.id, action: 'auth.login', ip });
  return user;
}

/** Хэш пароля bcrypt. */
export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/** Совпадает ли пароль с паролем пользователя. */
export async function verifyPassword(userId, password) {
  const secrets = await userModel.findSecrets(userId);
  return Boolean(secrets) && bcrypt.compare(text(password), secrets.password_hash);
}

/**
 * Полный вход завершён (пароль и, если включён, второй фактор) - счётчик неудач сбрасывается,
 * запоминается время входа, пользователь получает уведомление.
 * @returns {{ home: string }} куда направить пользователя
 */
export async function completeLogin(user, ip) {
  await userModel.registerSuccessfulLogin(user.id);
  await notificationService.notify(user.id, {
    type: 'security',
    title: 'Вход в кабинет',
    body: `Адрес ${ip}. Если это были не вы, смените пароль.`,
    link: '/security'
  });
  return { home: homeOf(user) };
}

/** Стартовая страница пользователя - кабинет клиента или рабочее место сотрудника. */
export const homeOf = (user) => (isClient(user) ? '/cabinet' : '/workplace');

/** Неверный второй фактор считается неудачным входом - после серии неудач учётная запись блокируется на время. */
export const recordFailedLogin = (userId) =>
  userModel.registerFailedLogin(userId, config.login.maxAttempts, config.login.lockMinutes);

/** Пользователь, если он не заблокирован и не исчерпал попытки входа, иначе null. */
export async function findActiveUser(userId) {
  const user = await userModel.findById(userId);
  if (!user || user.status === 'blocked' || isLockedNow(user)) return null;
  return user;
}

/** Согласие дублировать уведомления на почту. */
export const setNotifyEmail = (userId, enabled) => userModel.setNotifyEmail(userId, enabled);

/** Фамилия и имя клиента для шапки (у сотрудника анкеты нет). */
export async function personOf(user) {
  if (!isClient(user)) return { lastName: '', firstName: '' };
  const client = await clientModel.findByUserId(user.id);
  return { lastName: client?.last_name ?? '', firstName: client?.first_name ?? '' };
}
