import { query } from '../db/pool.js';

/**
 * Текущая банковская дата «ГГГГ-ММ-ДД» (таблица bank_state). Её сдвигает только закрытие операционного дня,
 * все операции и начисления проводятся по ней, а не по часам сервера.
 * @param {{query: Function}} [db] соединение транзакции, если дата нужна внутри неё
 * @returns {Promise<string>}
 */
export async function currentBankDate(db = { query }) {
  const { rows } = await db.query('SELECT bank_date FROM bank_state');
  return String(rows[0].bank_date).slice(0, 10);
}

/**
 * Переводит операционный день на следующую дату под блокировкой строки bank_state
 * (два параллельных закрытия дня выполняются по очереди).
 * @param {{query: Function}} db соединение транзакции
 * @param {(date:string) => string} next расчёт новой даты по текущей
 * @returns {Promise<string>} новая банковская дата
 */
export async function advanceBankDate(db, next) {
  const { rows } = await db.query('SELECT bank_date FROM bank_state FOR UPDATE');
  const date = next(String(rows[0].bank_date).slice(0, 10));
  await db.query('UPDATE bank_state SET bank_date = ?', [date]);
  return date;
}
