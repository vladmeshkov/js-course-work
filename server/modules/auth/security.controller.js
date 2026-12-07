import { AppError } from '../../shared/errors.js';
import * as mailService from '../notifications/mail.service.js';
import * as authService from './auth.service.js';
import * as notificationService from '../notifications/notification.service.js';
import * as twoFactorService from './two-factor.service.js';

/** Страница «Безопасность»: состояние двухфакторной защиты и почты. */
export async function show(req, res) {
  const locked = await twoFactorService.isMandatoryFor(req.user);
  const email = req.user.role_code === 'client' ? await mailService.emailOf(req.user.id) : null;
  res.json({
    locked,
    left: req.user.totp_enabled ? await twoFactorService.recoveryLeft(req.user.id) : 0,
    mail: { enabled: mailService.enabled(), email: email ? mailService.maskEmail(email) : null }
  });
}

export async function setEmailNotifications(req, res) {
  const enabled = req.body.enabled === true || req.body.enabled === 'on';
  await authService.setNotifyEmail(req.user.id, enabled);
  res.json({
    status: 'ok',
    enabled,
    message: enabled ? 'Уведомления будут дублироваться на почту' : 'Дублирование на почту отключено'
  });
}

/** Начало настройки: секрет и QR-код. Секрет живёт в сессии (зашифрованным) до подтверждения кодом. */
export async function showSetup(req, res) {
  const { pending, setup } = await twoFactorService.setupFor(req.user, req.session.pendingSecret);
  req.session.pendingSecret = pending;
  res.json(setup);
}

/** Подтверждение настройки. Резервные коды приходят только в этом ответе. */
export async function confirmSetup(req, res) {
  const pending = req.session.pendingSecret;
  if (!pending) throw new AppError('Начните настройку заново', 409, 'setup_expired');
  const recoveryCodes = await twoFactorService.confirmSetup(req.user, pending, req.body.password, req.body.code);
  delete req.session.pendingSecret;
  res.json({ status: 'ok', message: 'Двухфакторная защита включена', recoveryCodes });
}

export async function disable(req, res) {
  await twoFactorService.disable(req.user, req.body.password, req.body.code);
  res.json({ status: 'ok', message: 'Двухфакторная защита отключена' });
}

/** Страница уведомлений (?before=id для продолжения). Показанные отмечаются прочитанными, в ответе прежний статус. */
export async function notifications(req, res) {
  const before = Number.parseInt(req.query.before, 10);
  res.json(await notificationService.page(req.user.id, before > 0 ? before : null));
}
