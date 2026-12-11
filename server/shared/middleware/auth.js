import { config } from '../../config/index.js';
import { AppError, ForbiddenError } from '../errors.js';
import * as userModel from '../../modules/auth/user.model.js';
import * as settingsModel from '../../modules/settings/settings.model.js';
import { isClient } from '../roles.js';

/** Абсолютный срок сессии после входа и допустимый простой. */
const SESSION_ABSOLUTE_MS = config.session.absoluteMs;
const SESSION_IDLE_MS = config.session.idleMs;
// отметка активности пишется не чаще раза в минуту, чтобы не сохранять сессию на каждый запрос
const SEEN_UPDATE_MS = 60 * 1000;

/**
 * Загружает пользователя сессии в req.user. Сессия завершается через 8 часов после входа
 * и после 30 минут без запросов, даже если cookie ещё действует (украденный идентификатор живёт недолго).
 */
export async function loadUser(req, res, next) {
  req.user = null;
  const now = Date.now();
  const s = req.session;
  if (
    s.userId &&
    s.loginAt &&
    (now - s.loginAt > SESSION_ABSOLUTE_MS || now - (s.seenAt ?? s.loginAt) > SESSION_IDLE_MS)
  ) {
    delete s.userId;
    delete s.loginAt;
    delete s.seenAt;
  }
  if (s.userId && now - (s.seenAt ?? 0) > SEEN_UPDATE_MS) s.seenAt = now;
  if (s.userId) {
    const user = await userModel.findById(s.userId);
    // после смены пароля версия сессий растёт - прежние сессии на других устройствах завершаются
    if (user && user.status === 'active' && (s.sessionVersion ?? 0) === user.session_version) req.user = user;
    else delete s.userId;
  }
  next();
}

// адреса, без которых сотрудник не сможет настроить 2FA или выйти
const OPEN_FOR_SETUP = /^\/(session|security|logout|login|health|notifications)(\/|$)/;

/**
 * Сотрудник без двухфакторной защиты, когда она обязательна, может только настроить её и выйти.
 * Остальные запросы получают ошибку staff_2fa_required, по ней клиент открывает страницу настройки.
 */
export async function enforceStaff2fa(req, res, next) {
  const u = req.user;
  if (!u || isClient(u) || u.totp_enabled || OPEN_FOR_SETUP.test(req.path)) return next();
  if (!(await staff2faRequired())) return next();
  throw new AppError(
    'Для сотрудников банка двухфакторная защита обязательна. Настройте её, чтобы продолжить работу.',
    403,
    'staff_2fa_required'
  );
}

/** Обязательна ли 2FA для сотрудников (настройка банка). */
async function staff2faRequired() {
  return (await settingsModel.getNumber('security.require_2fa_staff')) === 1;
}

/** Пускает только вошедших. */
export function requireAuth(req, res, next) {
  if (!req.user) throw new AppError('Войдите в кабинет', 401, 'unauthorized');
  next();
}

/** Маршрут проверяет право, а не название роли. */
export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return requireAuth(req, res, next);
    if (!req.user.permissions.includes(permission)) throw new ForbiddenError();
    next();
  };
}

/** Только сотрудники банка (любая роль, кроме клиента). */
export function requireStaff(req, res, next) {
  if (!req.user) return requireAuth(req, res, next);
  if (isClient(req.user)) throw new ForbiddenError();
  next();
}

/** Только клиент банка. */
export function requireClient(req, res, next) {
  if (!req.user) return requireAuth(req, res, next);
  if (!isClient(req.user)) throw new ForbiddenError();
  next();
}
