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
import { isClient } from '../../shared/roles.js';

// Двухфакторная защита (TOTP, коды из приложения вроде Google Authenticator).
// При включении сервер выдаёт секрет и QR, пользователь вводит код из приложения - защита включается,
// и он получает 10 резервных кодов. Мы храним только их хэши, поэтому показать коды можно лишь один раз.
// Вход - после пароля нужен код из приложения или резервный код. Секрет в базе зашифрован (AES-256-GCM).

const RECOVERY_COUNT = 10;

/**
 * Параметры настройки - секрет, ссылка для приложения и QR в виде SVG.
 * До подтверждения секрет хранится в сессии только зашифрованным (pending), ведь сессии лежат в таблице базы.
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

/** Резервные коды вида XXXXX-XXXXX. */
function newRecoveryCodes() {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

/** пробелы и дефисы в коде не важны */
const normalizeCode = (code) =>
  String(code ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** Пароль перед изменением защиты - неверный пароль попадает в журнал аудита. */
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

/** Код из приложения. Один и тот же код дважды не принимается. */
async function appCodeOk(userId, secrets, code) {
  const lastStep = secrets.totp_last_step === null ? null : Number(secrets.totp_last_step);
  const step = verify(decrypt(secrets.totp_secret_enc), code, { lastStep });
  if (step === null) return null;
  // Запись в базе с условием «шаг больше прошлого», поэтому из двух одновременных входов с одним кодом пройдёт один.
  return twoFactorModel.acceptStep(userId, step);
}

/** Резервный код - годится один раз, о его использовании пользователь получает уведомление. */
async function recoveryCodeOk(userId, code) {
  const clean = normalizeCode(code);
  if (clean.length < 8) return false;
  if (!(await twoFactorModel.useRecoveryCode(userId, lookupHash(clean)))) return false;
  await auditService.log({ userId, action: '2fa.recovery_used', entity: 'user', entityId: userId });
  await notificationService.notify(userId, {
    type: 'security',
    title: 'Вход по резервному коду',
    body: 'Использован один из резервных кодов. Проверьте, что это были вы.',
    link: '/security'
  });
  return true;
}

/**
 * Проверка второго фактора при входе - код из приложения или резервный код.
 * @returns {Promise<boolean>}
 */
export async function verifyLogin(userId, code) {
  const secrets = await userModel.findSecrets(userId);
  if (!secrets?.totp_secret_enc) return false;
  const byApp = await appCodeOk(userId, secrets, code);
  if (byApp !== null) return byApp;
  return recoveryCodeOk(userId, code);
}

export const recoveryLeft = (userId) => twoFactorModel.recoveryLeft(userId);

/** Отключение - нужен пароль и действующий код. */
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

/** Обязательна ли двухфакторная защита пользователю - для сотрудников, если это включено в настройках. */
export async function isMandatoryFor(user) {
  return !isClient(user) && (await settingsModel.getNumber('security.require_2fa_staff')) === 1;
}
