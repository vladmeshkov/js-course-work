import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { withTransaction } from '../../db/pool.js';
import { decrypt, encrypt, lookupHash } from '../../shared/crypto.js';
import { AppError, BusinessError, ValidationError } from '../../shared/errors.js';
import { generateSecret, otpauthUrl, verify } from './totp.js';
import * as settingsModel from '../settings/settings.model.js';
import * as userModel from './user.model.js';
import * as twoFactorModel from './two-factor.model.js';
import * as auditService from '../audit/audit.service.js';
import { verifyPassword } from './auth.service.js';
import * as notificationService from '../notifications/notification.service.js';

/*
 * Двухфакторная аутентификация (TOTP).
 * Включение: сервер выдаёт секрет и QR, пользователь вводит код из приложения, после этого 2FA включается
 * и выдаются 10 резервных кодов (хранятся только хэши, показываются один раз).
 * Вход: после пароля требуется код из приложения или резервный код. Секрет хранится зашифрованным (AES-256-GCM).
 */

const RECOVERY_COUNT = 10;

/**
 * Параметры настройки: секрет, ссылка для приложения и QR в виде SVG.
 * До подтверждения секрет хранится в сессии только зашифрованным (pending): хранилище сессий - таблица в базе.
 * @param {string} [pending] секрет начатой настройки (зашифрованный), чтобы показать тот же QR повторно
 */
export async function setupFor(user, pending) {
  if (user.totp_enabled) throw new AppError('Двухфакторная защита уже включена', 409, 'already_enabled');
  const previous = openPending(pending);
  const secret = previous ?? generateSecret();
  const url = otpauthUrl({ secret, account: user.login });
  return {
    pending: previous ? pending : encrypt(secret),
    setup: { secret, url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 }) }
  };
}

/** Секрет начатой настройки или null, если его нет или он не расшифровывается (сессия до смены ключа). */
function openPending(pending) {
  if (!pending) return null;
  try {
    return decrypt(pending);
  } catch {
    return null;
  }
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

/** Пароль перед изменением защиты: неверный пароль попадает в журнал аудита. */
async function requirePassword(user, password, action) {
  if (await verifyPassword(user.id, password)) return;
  await auditService.log({ userId: user.id, action, result: 'failure', entity: 'user', entityId: user.id });
  throw new ValidationError({ password: 'Неверный пароль' });
}

/**
 * Подтверждает настройку паролем и кодом из приложения и включает 2FA. Пароль нужен, чтобы 2FA не мог
 * привязать к чужой учётной записи тот, кто получил её открытую сессию.
 * @param {string} pending зашифрованный секрет начатой настройки
 * @returns {Promise<string[]>} резервные коды (показываются один раз и нигде не хранятся в открытом виде)
 */
export async function confirmSetup(user, pending, password, code) {
  if (user.totp_enabled) throw new BusinessError('Двухфакторная защита уже включена');
  await requirePassword(user, password, '2fa.enable');
  const secret = openPending(pending);
  if (!secret) throw new AppError('Начните настройку заново', 409, 'setup_expired');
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
  const user = await userModel.findSecrets(userId);
  if (!user?.totp_secret_enc) return false;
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
  await requirePassword(user, password, '2fa.disable');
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
