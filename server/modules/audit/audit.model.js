import { query } from '../../db/pool.js';
import { likePattern } from '../../shared/validate.js';

export async function insert(db, e) {
  await (db ?? { query }).query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, result, ip, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      e.userId ?? null,
      e.action,
      e.entity ?? null,
      e.entityId == null ? null : String(e.entityId),
      e.result ?? 'success',
      e.ip ?? null,
      JSON.stringify(e.details ?? {})
    ]
  );
}

export async function latest(limit = 100) {
  const { rows } = await query(
    `SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.result, a.ip, u.login
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ?`,
    [limit]
  );
  return rows;
}

/** Журнал аудита с фильтрами: логин, начало кода действия, результат, последние days дней. Страница: limit записей с offset. */
export async function search({ login = '', action = '', result = '', days = 0 } = {}, { limit = 50, offset = 0 } = {}) {
  const params = [];
  const where = [];
  if (login) {
    params.push(likePattern(login.toLowerCase()));
    where.push('lower(u.login) LIKE ?');
  }
  if (action) {
    params.push(likePattern(action, { prefix: true }));
    where.push('a.action LIKE ?');
  }
  if (result) {
    params.push(result);
    where.push('a.result = ?');
  }
  if (days) {
    params.push(days);
    where.push('a.at >= UTC_TIMESTAMP(3) - INTERVAL ? DAY');
  }
  const from = `FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  const { rows } = await query(
    `SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.result, a.ip, a.details, u.login
     ${from} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const { rows: count } = await query(`SELECT COUNT(*) AS total ${from}`, params);
  return { rows, total: Number(count[0].total) };
}

export async function recentForUser(userId, actions, limit = 5) {
  const { rows } = await query(
    `SELECT at, action, result, ip FROM audit_log
     WHERE user_id = ? AND action IN (${actions.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT ?`,
    [userId, ...actions, limit]
  );
  return rows;
}
