import { query } from '../../db/pool.js';
import { formatAmount } from '../../shared/money.js';
import * as mailService from './mail.service.js';
import * as notificationModel from './notification.model.js';
import * as accountModel from '../accounts/account.model.js';

/*
 * Уведомления клиента и сотрудника внутри кабинета. Создаются в той же транзакции, что и событие,
 * поэтому уведомление не появится, если операция откатилась.
 * Если настроена почта (SMTP_HOST), уведомление ставится в очередь писем mailService.enqueue в той же транзакции.
 */

export const money = (minor, currency = 'BYN') => `${formatAmount(minor)} ${currency}`;

/**
 * @param {number | null} userId получатель (null: ничего не делаем)
 * @param {{type:string, title:string, body?:string, link?:string}} n
 * @param {{query: Function}} [db] клиент транзакции
 */
export async function notify(userId, { type, title, body = '', link = null }, db = { query }) {
  if (!userId) return;
  // текст уведомления может содержать ввод сотрудника (причина отказа и т. п.): обрезается под размер столбцов
  const t = String(title).slice(0, 200);
  const b = String(body ?? '').slice(0, 1000);
  await notificationModel.insert(db, { userId, type, title: t, body: b, link });
  await mailService.enqueue(userId, { title: t, body: b }, db);
}

/** Уведомление владельцу счёта (если владелец клиент банка). */
export async function notifyAccountOwner(accountId, n, db = { query }) {
  await notify(await accountModel.ownerUserId(accountId, db), n, db);
}

export const unreadCount = (userId, db) => notificationModel.unreadCount(userId, db);
export const PAGE_SIZE = 20;

/**
 * Страница уведомлений. Берётся на одну запись больше, чтобы узнать, есть ли продолжение;
 * показанные записи отмечаются прочитанными.
 * @returns {Promise<{ items: object[], next: number | null }>}
 */
export async function page(userId, before = null) {
  const rows = await notificationModel.listForUser(userId, PAGE_SIZE + 1, before);
  const items = rows.slice(0, PAGE_SIZE);
  if (items.length) await notificationModel.markRangeRead(userId, items.at(-1).id, items[0].id);
  return { items, next: rows.length > PAGE_SIZE ? items.at(-1).id : null };
}
export const markRead = (userId, id) => notificationModel.markRead(userId, id);
