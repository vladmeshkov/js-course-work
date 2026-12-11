import { AppError } from '../../shared/errors.js';
import * as authService from './auth.service.js';
import * as auditService from '../audit/audit.service.js';
import * as twoFactorService from './two-factor.service.js';
import { newCsrfToken } from '../../shared/middleware/csrf.js';

/**
 * Завершает вход - новый идентификатор сессии защищает от фиксации сессии.
 * Клиент попадает на главную кабинета, сотрудник на рабочее место.
 */
async function completeLogin(req, res, user) {
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  req.session.userId = user.id;
  req.session.sessionVersion = user.session_version;
  // новый токен CSRF вместе с новой сессией - клиент забирает его из GET /api/session после входа
  req.session.csrfToken = newCsrfToken();
  req.session.loginAt = Date.now();
  const { home } = await authService.completeLogin(user, req.ip);
  res.json({ status: 'ok', home });
}

/** Вход по логину и паролю. Если включена 2FA, сессия ждёт код. */
export async function login(req, res) {
  const user = await authService.login(req.body.login, req.body.password, req.ip);
  if (user.totp_enabled) {
    // пароль верный, нужен второй фактор - пользователь пока не авторизован
    req.session.pending2fa = { userId: user.id, attempts: 0, at: Date.now() };
    return res.json({ status: '2fa' });
  }
  await completeLogin(req, res, user);
}

// Второй шаг входа ждёт 5 минут и терпит 5 неверных кодов - перебором шестизначный код не подобрать.
const PENDING_MINUTES = 5;
const MAX_2FA_ATTEMPTS = 5;

/** Незавершённый вход, ждущий кода 2FA; через PENDING_MINUTES он забывается. */
function pending(req) {
  const p = req.session.pending2fa;
  if (!p || Date.now() - p.at > PENDING_MINUTES * 60 * 1000) {
    delete req.session.pending2fa;
    return null;
  }
  return p;
}

/** Второй шаг входа - код из приложения или резервный код. */
export async function verify2fa(req, res) {
  const p = pending(req);
  if (!p) throw new AppError('Время подтверждения истекло. Войдите заново', 401, 'login_expired');
  // пока вводили код, учётную запись могли заблокировать за неудачные попытки
  const user = await authService.findActiveUser(p.userId);
  if (!user) {
    delete req.session.pending2fa;
    throw new AppError('Слишком много неудачных попыток входа. Повторите позже', 429, 'login_expired');
  }
  if (await twoFactorService.verifyLogin(p.userId, req.body.code)) {
    delete req.session.pending2fa;
    await auditService.log({ userId: user.id, action: 'auth.2fa', ip: req.ip });
    return completeLogin(req, res, user);
  }
  p.attempts += 1;
  await auditService.log({ userId: p.userId, action: 'auth.2fa', result: 'failure', ip: req.ip });
  await authService.recordFailedLogin(p.userId);
  if (p.attempts >= MAX_2FA_ATTEMPTS) {
    delete req.session.pending2fa;
    throw new AppError('Слишком много неверных кодов. Войдите заново', 429, 'login_expired');
  }
  req.session.pending2fa = p;
  throw new AppError(`Неверный код. Осталось попыток: ${MAX_2FA_ATTEMPTS - p.attempts}`, 401, 'otp_wrong');
}

/** Есть ли незавершённый вход с вводом кода (клиент решает, показывать ли страницу ввода кода). */
export function pending2fa(req, res) {
  res.json({ pending: Boolean(pending(req)) });
}

/** Выход. Сессия удаляется из базы, cookie стирается. */
export async function logout(req, res) {
  const userId = req.session.userId;
  // выход без входа (истёкшая сессия, повторное нажатие) в журнал не пишется
  if (userId) await auditService.log({ userId, action: 'auth.logout', ip: req.ip });
  await new Promise((resolve, reject) => req.session.destroy((e) => (e ? reject(e) : resolve())));
  res.clearCookie('sid');
  res.json({ status: 'ok' });
}

/** Регистрация клиента. Анкета уходит на проверку. */
export async function register(req, res) {
  await authService.register(req.body, req.ip);
  res.status(201).json({
    status: 'ok',
    message: 'Заявка принята. Счёт откроют после проверки анкеты, статус виден в кабинете.'
  });
}
