import { pool } from '../../db/pool.js';

/* Курсы Национального банка и спреды банка (наценка к курсу при покупке и продаже). */

/** Сохраняет курс на текущую банковскую дату (повторная загрузка за ту же дату обновляет значение). */
export async function upsertRate(currency, { rate, scale }, db = pool) {
  await db.query(
    `INSERT INTO exchange_rates (currency, rate_date, rate, scale)
     VALUES (?, (SELECT bank_date FROM bank_state), ?, ?)
     AS new ON DUPLICATE KEY UPDATE rate = new.rate, scale = new.scale`,
    [currency, rate, scale]
  );
}

/** Последний курс каждой валюты вместе со спредом. */
export async function latestWithSpreads(db = pool) {
  const { rows } = await db.query(
    `SELECT r.currency, r.rate, r.scale, s.buy_percent, s.sell_percent
     FROM exchange_rates r JOIN rate_spreads s ON s.currency = r.currency
     WHERE r.rate_date = (SELECT MAX(e.rate_date) FROM exchange_rates e WHERE e.currency = r.currency)
     ORDER BY r.currency`
  );
  return rows;
}

/** Спреды банка с последним курсом Национального банка по каждой валюте. */
export async function spreadsWithLatestRate() {
  const { rows } = await pool.query(
    `SELECT s.currency, s.buy_percent, s.sell_percent, r.rate, r.scale, r.rate_date
     FROM rate_spreads s LEFT JOIN LATERAL (SELECT * FROM exchange_rates e WHERE e.currency = s.currency ORDER BY rate_date DESC LIMIT 1) r ON true
     ORDER BY s.currency`
  );
  return rows;
}

/** Возвращает false, если валюты нет в справочнике. */
export async function updateSpread(db, { currency, buy, sell }) {
  const { rowCount } = await db.query('UPDATE rate_spreads SET buy_percent = ?, sell_percent = ? WHERE currency = ?', [
    buy,
    sell,
    currency
  ]);
  return rowCount > 0;
}
