import { query } from '../../db/pool.js';

/* Уведомления внутри кабинета. */

export async function insert(db, { userId, type, title, body, link }) {
  await db.query('INSERT INTO notifications (user_id, type, title, body, link) VALUES (?, ?, ?, ?, ?)', [
    userId,
    type,
    title,
    body,
    link
  ]);
}

export async function unreadCount(userId, db = { query }) {
  const { rows } = await db.query('SELECT count(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [
    userId
  ]);
  return rows[0].n;
}

/** Страница уведомлений от новых к старым: before - id, после которого продолжить (ключевая пагинация по индексу). */
export async function listForUser(userId, limit, before = null) {
  const { rows } = await query(
    `SELECT id, type, title, body, link, created_at, read_at FROM notifications
      WHERE user_id = ?${before ? ' AND id < ?' : ''} ORDER BY id DESC LIMIT ?`,
    before ? [userId, before, limit] : [userId, limit]
  );
  return rows;
}

/** Отмечает прочитанными уведомления с id в диапазоне (показанная страница). */
export async function markRangeRead(userId, fromId, toId) {
  await query(
    'UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND id BETWEEN ? AND ? AND read_at IS NULL',
    [userId, fromId, toId]
  );
}

/** Отмечает прочитанными все уведомления пользователя или одно (id). */
export async function markRead(userId, id = null) {
  await query(
    'UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND (? IS NULL OR id = ?) AND read_at IS NULL',
    [userId, id, id]
  );
}
