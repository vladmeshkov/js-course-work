import * as notificationService from './notification.service.js';

/** Страница уведомлений (?before=id для продолжения). Показанные отмечаются прочитанными, в ответе прежний статус. */
export async function list(req, res) {
  const before = Number.parseInt(req.query.before, 10);
  res.json(await notificationService.page(req.user.id, before > 0 ? before : null));
}
