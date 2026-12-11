import { query } from '../../db/pool.js';

/* Адреса почты клиентов и очередь писем (transactional outbox). */

/** Адрес электронной почты клиента. onlySubscribed - только если клиент согласился на уведомления по почте. */
export async function emailOf(userId, { onlySubscribed = false } = {}, db = { query }) {
  const { rows } = await db.query(
    `SELECT c.email FROM users u JOIN clients c ON c.user_id = u.id
     WHERE u.id = ? AND c.email IS NOT NULL AND (? = false OR u.notify_email)`,
    [userId, onlySubscribed]
  );
  return rows[0]?.email || null;
}

/** Письмо в очередь, отправит фоновая задача. */
export async function enqueue(db, { userId, to, subject, body }) {
  await db.query('INSERT INTO mail_outbox (user_id, to_email, subject, body) VALUES (?, ?, ?, ?)', [
    userId,
    to,
    subject,
    body
  ]);
}

/** Письма, которые пора отправить (новые и отложенные после ошибки). */
export async function listPending(limit) {
  return (
    await query(
      `SELECT id, to_email, subject, body, attempts FROM mail_outbox WHERE status = 'pending'
       AND (next_attempt_at IS NULL OR next_attempt_at <= UTC_TIMESTAMP(3)) ORDER BY id LIMIT ?`,
      [limit]
    )
  ).rows;
}

export async function markSent(id) {
  await query(
    "UPDATE mail_outbox SET status = 'sent', sent_at = UTC_TIMESTAMP(3), attempts = attempts + 1 WHERE id = ?",
    [id]
  );
}

/**
 * Неудачная попытка - письмо остаётся в очереди до следующей попытки через retryMinutes
 * или (dead) помечается как неотправленное.
 */
export async function markFailed(id, error, { dead, retryMinutes }) {
  await query(
    `UPDATE mail_outbox SET status = ?, attempts = attempts + 1, last_error = ?,
       next_attempt_at = UTC_TIMESTAMP(3) + INTERVAL ? MINUTE WHERE id = ?`,
    [dead ? 'failed' : 'pending', String(error).slice(0, 300), retryMinutes, id]
  );
}
