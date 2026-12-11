import { query } from '../../db/pool.js';

// Настройки банка - пары ключ-значение, значение строкой. Если ключа нет, это ошибка в начальных данных,
// а не у пользователя, поэтому бросается обычный Error.

export async function getNumber(key, db = { query }) {
  const { rows } = await db.query('SELECT value FROM settings WHERE `key` = ?', [key]);
  if (!rows[0]) throw new Error(`Нет настройки ${key}`);
  return Number(rows[0].value);
}

/**
 * Несколько числовых настроек одним запросом.
 * @param {string[]} keys
 * @returns {Promise<Record<string, number>>}
 */
export async function getNumbers(keys, db = { query }) {
  const { rows } = await db.query(`SELECT \`key\`, value FROM settings WHERE \`key\` IN (?)`, [keys]);
  const values = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  const missing = keys.find((k) => !(k in values));
  if (missing) throw new Error(`Нет настройки ${missing}`);
  return values;
}

/** Меняет настройку банка (лимит, комиссию, порог). */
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
