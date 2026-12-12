import { query } from '../db/pool.js';

// Текущая банковская дата «ГГГГ-ММ-ДД» (таблица bank_state). Её сдвигает только закрытие операционного дня,
// все операции и начисления проводятся по ней, а не по часам сервера.
// db - соединение транзакции, если дата нужна внутри неё
export async function currentBankDate(db = { query }) {
  const { rows } = await db.query('SELECT bank_date FROM bank_state');
  return String(rows[0].bank_date).slice(0, 10);
}

// Переводит операционный день на следующую дату под блокировкой строки bank_state
// (два параллельных закрытия дня выполняются по очереди).
// db - соединение транзакции
// next - расчёт новой даты по текущей
// -> новая банковская дата
export async function advanceBankDate(db, next) {
  const { rows } = await db.query('SELECT bank_date FROM bank_state FOR UPDATE');
  const date = next(String(rows[0].bank_date).slice(0, 10));
  await db.query('UPDATE bank_state SET bank_date = ?', [date]);
  return date;
}
