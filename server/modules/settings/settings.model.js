import { query } from '../../db/pool.js';

export async function getNumber(key, db = { query }) {
  const { rows } = await db.query('SELECT value FROM settings WHERE `key` = ?', [key]);
  if (!rows[0]) throw new Error(`Нет настройки ${key}`);
  return Number(rows[0].value);
}

export async function set(key, value, db = { query }) {
  await db.query('UPDATE settings SET value = ?, updated_at = UTC_TIMESTAMP(3) WHERE `key` = ?', [String(value), key]);
}

export async function listAll() {
  return (await query('SELECT `key`, value FROM settings')).rows;
}

/** Значение настройки, заблокированное до конца транзакции. */
export async function lockValue(db, key) {
  const { rows } = await db.query('SELECT value FROM settings WHERE `key` = ? FOR UPDATE', [key]);
  return rows[0]?.value;
}
