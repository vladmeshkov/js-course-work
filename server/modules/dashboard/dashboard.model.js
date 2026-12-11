import { query } from '../../db/pool.js';

/* Сводные запросы главной страницы клиента. Только чтение. */

/** Последние операции по счетам клиента (без служебных переносов при открытии вклада и выдаче кредита). */
export async function recentOperations(accountIds, limit = 6) {
  // пустой список дал бы "IN ()" - ошибку синтаксиса MySQL, счёта с id 0 не бывает
  const ids = accountIds.length ? accountIds : [0];
  const { rows } = await query(
    `SELECT p.id, p.currency, p.bank_date, d.type, d.description,
            CASE WHEN p.credit_account_id IN (?) THEN p.amount ELSE -p.amount END AS signed
     FROM postings p JOIN documents d ON d.id = p.document_id
     WHERE (p.credit_account_id IN (?) OR p.debit_account_id IN (?))
       AND d.type NOT IN ('deposit_open', 'deposit_return', 'loan_issue')
     ORDER BY p.id DESC LIMIT ?`,
    [ids, ids, ids, limit]
  );
  return rows;
}

export async function countCards(clientId) {
  return (await query("SELECT count(*) AS n FROM cards WHERE client_id = ? AND status <> 'closed'", [clientId])).rows[0]
    .n;
}

/** Последние четыре цифры самой новой действующей карты клиента. */
export async function lastCard(clientId) {
  const { rows } = await query(
    "SELECT last4 FROM cards WHERE client_id = ? AND status <> 'closed' ORDER BY id DESC LIMIT 1",
    [clientId]
  );
  return rows[0]?.last4 ?? null;
}

/** Сколько вкладов и сколько на них денег. */
export async function depositsSummary(clientId) {
  const {
    rows: [r]
  } = await query(
    `SELECT count(*) AS n, COALESCE(sum(a.balance), 0) AS total
     FROM deposits d JOIN accounts a ON a.id = d.account_id WHERE d.client_id = ? AND d.status = 'active'`,
    [clientId]
  );
  return { count: r.n, total: Number(r.total) };
}

/** Сколько кредитов и общий остаток долга. */
export async function loansSummary(clientId) {
  const {
    rows: [r]
  } = await query(
    `SELECT count(*) AS n, COALESCE(sum(principal_balance), 0) AS debt FROM loans WHERE client_id = ? AND status = 'active'`,
    [clientId]
  );
  return { count: r.n, debt: Number(r.debt) };
}

/** Ближайший плановый или просроченный платёж по кредитам клиента. */
export async function nextLoanPayment(clientId) {
  const {
    rows: [r]
  } = await query(
    `SELECT s.due_date, s.principal + s.interest + s.penalty AS total, s.status
     FROM loan_schedule s JOIN loans l ON l.id = s.loan_id
     WHERE l.client_id = ? AND l.status = 'active' AND s.status IN ('planned', 'overdue') ORDER BY s.due_date LIMIT 1`,
    [clientId]
  );
  return r ? { dueDate: r.due_date, total: Number(r.total), overdue: r.status === 'overdue' } : null;
}

/** Лучшие ставки действующих продуктов - максимальная по вкладам и минимальная по кредитам. */
export async function bestRates() {
  const {
    rows: [d]
  } = await query('SELECT max(rate_percent) AS rate FROM deposit_products WHERE active');
  const {
    rows: [l]
  } = await query('SELECT min(rate_percent) AS rate FROM loan_products WHERE active');
  return { maxDepositRate: Number(d.rate), minLoanRate: Number(l.rate) };
}
