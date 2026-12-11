import { navFor } from './navigation.js';
import { newCsrfToken } from '../../shared/middleware/csrf.js';
import * as notificationService from '../notifications/notification.service.js';
import * as authService from './auth.service.js';

/** Состояние сессии для клиентской части - пользователь, меню, число непрочитанных уведомлений и токен CSRF. */
export async function get(req, res) {
  if (!req.session.csrfToken) req.session.csrfToken = newCsrfToken();
  const u = req.user;
  res.json({
    csrfToken: req.session.csrfToken,
    user: u && {
      id: u.id,
      login: u.login,
      roleCode: u.role_code,
      roleName: u.role_name,
      permissions: u.permissions,
      totpEnabled: u.totp_enabled,
      notifyEmail: u.notify_email,
      home: authService.homeOf(u),
      ...(await authService.personOf(u))
    },
    nav: navFor(u),
    unread: u ? await notificationService.unreadCount(u.id) : 0
  });
}
