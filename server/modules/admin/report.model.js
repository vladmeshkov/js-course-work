import { query } from '../../db/pool.js';

/* Запросы отчётов администратора: оборотно-сальдовая ведомость и показатели портфеля. Только чтение. */

/** Остаток на начало и обороты по Дт и Кт за период по балансовым счетам в одной валюте. */
export async function turnoversByBalanceCode({ from, to, currency }) {
  const { rows } = await query(
    `WITH moves AS (
       SELECT a.balance_code AS code, p.bank_date, p.amount AS debit, 0 AS credit
         FROM postings p JOIN accounts a ON a.id = p.debit_account_id WHERE p.currency = ?
       UNION ALL
       SELECT a.balance_code, p.bank_date, 0, p.amount
         FROM postings p JOIN accounts a ON a.id = p.credit_account_id WHERE p.currency = ?)
     SELECT code,
       COALESCE(SUM(CASE WHEN bank_date < ? THEN credit - debit END), 0) AS opening,
       COALESCE(SUM(CASE WHEN bank_date BETWEEN ? AND ? THEN debit END), 0) AS debit_turn,
       COALESCE(SUM(CASE WHEN bank_date BETWEEN ? AND ? THEN credit END), 0) AS credit_turn
     FROM moves WHERE bank_date <= ? GROUP BY code ORDER BY code`,
    [currency, currency, from, from, to, from, to, to]
  );
  return rows.map((r) => ({
    code: r.code,
    opening: Number(r.opening),
    debit: Number(r.debit_turn),
    credit: Number(r.credit_turn)
  }));
}

/** Число действующих кредитов и остаток основного долга. */
export async function activeLoansTotal() {
  const {
    rows: [r]
  } = await query(
    `SELECT count(*) AS cnt, COALESCE(sum(principal_balance), 0) AS principal FROM loans WHERE status = 'active'`
  );
  return { count: r.cnt, principal: Number(r.principal) };
}

/** Кредиты с просрочкой: остаток долга и дата самого раннего просроченного платежа. */
export async function overdueLoans() {
  const { rows } = await query(
    `SELECT l.id, l.principal_balance, min(s.due_date) AS first_due
     FROM loans l JOIN loan_schedule s ON s.loan_id = l.id AND s.status = 'overdue' WHERE l.status = 'active' GROUP BY l.id`
  );
  return rows.map((r) => ({
    id: r.id,
    principal: Number(r.principal_balance),
    firstDue: String(r.first_due).slice(0, 10)
  }));
}

/** Действующие вклады по валютам. */
export async function activeDepositsByCurrency() {
  const { rows } = await query(
    `SELECT d.currency, count(*) AS cnt, COALESCE(sum(a.balance), 0) AS total
     FROM deposits d JOIN accounts a ON a.id = d.account_id WHERE d.status = 'active' GROUP BY d.currency ORDER BY d.currency`
  );
  return rows.map((d) => ({ currency: d.currency, count: d.cnt, total: Number(d.total) }));
}

/** Число клиентских операций (переводы, платежи, покупки) с даты since. */
export async function clientOperationsSince(since) {
  const {
    rows: [r]
  } = await query(
    `SELECT count(DISTINCT d.id) AS cnt FROM documents d WHERE d.bank_date >= ? AND d.type IN ('transfer_own', 'transfer_client', 'payment', 'card_purchase')`,
    [since]
  );
  return r.cnt;
}

/** Документы по видам с даты since: количество и оборот в BYN. */
export async function documentsByType(since) {
  const { rows } = await query(
    `SELECT d.type, count(*) AS cnt, COALESCE(sum(CASE WHEN p.currency = 'BYN' THEN p.amount END), 0) AS byn
     FROM documents d JOIN postings p ON p.document_id = d.id WHERE d.bank_date >= ? GROUP BY d.type ORDER BY cnt DESC`,
    [since]
  );
  return rows.map((t) => ({ type: t.type, count: t.cnt, byn: Number(t.byn) }));
}

/** Ненулевые остатки внутренних счетов банка с назначением purpose (income, expense) по валютам. */
export async function internalBalances(purpose) {
  const { rows } = await query(
    'SELECT currency, balance FROM accounts WHERE purpose = ? AND balance <> 0 ORDER BY currency',
    [purpose]
  );
  return rows.map((r) => ({ currency: r.currency, balance: Number(r.balance) }));
}
