import { Router } from 'express';
import { requireAuth } from '../../shared/middleware/auth.js';
import { limiter } from '../../shared/middleware/rate-limit.js';
import * as auth from './auth.controller.js';
import * as security from './security.controller.js';
import * as session from './session.controller.js';
import * as profile from './profile.controller.js';

/** Сессия, вход, регистрация, личный кабинет и безопасность (2FA, почта). Подключается под /api. */
const router = Router();

const MINUTE_MS = 60 * 1000;

// ограничение частоты попыток входа с одного адреса
const loginLimiter = limiter(
  15 * MINUTE_MS,
  30,
  'Слишком много попыток входа с вашего адреса. Повторите через 15 минут'
);

// регистрация - не больше 10 анкет в час с одного адреса (перебор номеров и нагрузка bcrypt)
const registerLimiter = limiter(60 * MINUTE_MS, 10, 'Слишком много заявок с вашего адреса. Повторите через час');

// действия с проверкой пароля (смена пароля и логина, включение и отключение 2FA):
// не больше 10 попыток за 15 минут (подбор пароля из открытой сессии)
const passwordLimiter = limiter(15 * MINUTE_MS, 10, 'Слишком много попыток ввода пароля. Повторите через 15 минут');

router.get('/session', session.get);
router.post('/login', loginLimiter, auth.login);
router.get('/login/2fa', auth.pending2fa);
router.post('/login/2fa', loginLimiter, auth.verify2fa);
router.post('/logout', auth.logout);
router.post('/register', registerLimiter, auth.register);
router.get('/profile', requireAuth, profile.show);
router.post('/profile/password', requireAuth, passwordLimiter, profile.changePassword);
router.post('/profile/contacts', requireAuth, profile.updateContacts);
router.post('/profile/login', requireAuth, passwordLimiter, profile.changeLogin);
router.get('/security', requireAuth, security.show);
router.get('/security/2fa/setup', requireAuth, security.showSetup);
router.post('/security/2fa/setup', requireAuth, passwordLimiter, security.confirmSetup);
router.post('/security/email', requireAuth, security.setEmailNotifications);
router.post('/security/2fa/disable', requireAuth, passwordLimiter, security.disable);

export default router;
