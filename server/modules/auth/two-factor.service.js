import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import QRCode from 'qrcode';
import { withTransaction } from '../../db/pool.js';
import { decrypt, encrypt, lookupHash } from '../../shared/crypto.js';
import { BusinessError, ValidationError } from '../../shared/errors.js';
import { generateSecret, otpauthUrl, verify } from './totp.js';
import * as settingsModel from '../settings/settings.model.js';
import * as userModel from './user.model.js';
import * as twoFactorModel from './two-factor.model.js';
import * as auditService from '../audit/audit.service.js';
import * as notificationService from '../notifications/notification.service.js';

/*
 * Двухфакторная аутентификация (TOTP).
 * Включение: сервер выдаёт секрет и QR, пользователь вводит код из приложения, после этого 2FA включается
 * и выдаются 10 резервных кодов (хранятся только хэши, показываются один раз).
 * Вход: после пароля требуется код из приложения или резервный код. Секрет хранится зашифрованным (AES-256-GCM).
 */

const RECOVERY_COUNT = 10;

/** Новые параметры настройки: секрет, ссылка для приложения и QR в виде SVG. */
export async function beginSetup(user) {
  if (user.totp_enabled) throw new BusinessError('Двухфакторная защита уже включена');
  const secret = generateSecret();
  const url = otpauthUrl({ secret, account: user.login });
  return { secret, url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 }) };
}

/** QR для повторного показа того же секрета (если пользователь ошибся в коде). */
export async function qrFor(user, secret) {
  const url = otpauthUrl({ secret, account: user.login });
  return { secret, url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 }) };
}

function newRecoveryCodes() {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

const normalizeCode = (code) =>
  String(code ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/**
 * Подтверждает настройку кодом из приложения и включает 2FA.
 * @returns {Promise<string[]>} резервные коды
 */
/**
 * Проверка пароля перед изменением защиты: без неё 2FA мог бы привязать к чужой учётной записи
 * любой, кто получил её открытую сессию.
 */
export async function checkPassword(user, password) {
  const fresh = await userModel.findById(user.id);
  if (!(await bcrypt.compare(String(password ?? ''), fresh.password_hash)))
    throw new ValidationError({ password: 'Неверный пароль' });
}

export async function confirmSetup(user, secret, code) {
  if (user.totp_enabled) throw new BusinessError('Двухфакторная защита уже включена');
  const step = verify(secret, code);
  if (step === null)
    throw new ValidationError({ code: 'Неверный код. Проверьте время на телефоне и попробуйте ещё раз' });
  const codes = newRecoveryCodes();
  await withTransaction(async (db) => {
    await twoFactorModel.enable(db, user.id, encrypt(secret), step);
    await twoFactorModel.replaceRecoveryCodes(
      db,
      user.id,
      codes.map((c) => lookupHash(normalizeCode(c)))
    );
    await auditService.log({ userId: user.id, action: '2fa.enable', entity: 'user', entityId: user.id }, db);
    await notificationService.notify(
      user.id,
      {
        type: 'security',
        title: 'Включена двухфакторная защита',
        body: 'Вход в кабинет теперь требует код из приложения-аутентификатора.',
        link: '/security'
      },
      db
    );
  });
  return codes;
}

/**
 * Проверка второго фактора при входе: код из приложения или резервный код.
 * @returns {Promise<boolean>}
 */
export async function verifyLogin(userId, code) {
  const user = await userModel.findById(userId);
  if (!user || !user.totp_enabled) return false;
  const step = verify(decrypt(user.totp_secret_enc), code, {
    lastStep: user.totp_last_step === null ? null : Number(user.totp_last_step)
  });
  if (step !== null) {
    // условие step > last защищает от гонки двух одновременных входов с одним кодом
    return twoFactorModel.acceptStep(userId, step);
  }
  const hash = lookupHash(normalizeCode(code));
  if (!hash || normalizeCode(code).length < 8) return false;
  if (await twoFactorModel.useRecoveryCode(userId, hash)) {
    await auditService.log({ userId, action: '2fa.recovery_used', entity: 'user', entityId: userId });
    await notificationService.notify(userId, {
      type: 'security',
      title: 'Вход по резервному коду',
      body: 'Использован один из резервных кодов. Проверьте, что это были вы.',
      link: '/security'
    });
    return true;
  }
  return false;
}

export const recoveryLeft = (userId) => twoFactorModel.recoveryLeft(userId);

/** Отключение: нужен пароль и действующий код. */
export async function disable(user, password, code) {
  const fresh = await userModel.findById(user.id);
  if (!fresh.totp_enabled) throw new BusinessError('Двухфакторная защита не включена');
  if (await isMandatoryFor(fresh)) {
    throw new BusinessError('Для сотрудников банка двухфакторная защита обязательна, отключить её нельзя');
  }
  if (!(await bcrypt.compare(String(password ?? ''), fresh.password_hash)))
    throw new ValidationError({ password: 'Неверный пароль' });
  if (!(await verifyLogin(user.id, code))) throw new ValidationError({ code: 'Неверный код' });
  await withTransaction(async (db) => {
    await twoFactorModel.disable(db, user.id);
    await twoFactorModel.replaceRecoveryCodes(db, user.id, []);
    await auditService.log({ userId: user.id, action: '2fa.disable', entity: 'user', entityId: user.id }, db);
    await notificationService.notify(
      user.id,
      {
        type: 'security',
        title: 'Двухфакторная защита отключена',
        body: 'Если это были не вы, срочно смените пароль и обратитесь в банк.',
        link: '/security'
      },
      db
    );
  });
}

/** Обязательна ли двухфакторная защита пользователю: для сотрудников, если это включено в настройках. */
export async function isMandatoryFor(user) {
  return user.role_code !== 'client' && (await settingsModel.getNumber('security.require_2fa_staff')) === 1;
}
