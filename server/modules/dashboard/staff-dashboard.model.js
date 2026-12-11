import { query } from '../../db/pool.js';

/* Счётчики и короткие очереди для главной страницы сотрудника. Только чтение. */

const COUNTERS = {
  kycSubmitted: "SELECT count(*) AS n FROM clients WHERE kyc_status = 'submitted'",
  cashToday:
    "SELECT count(*) AS n FROM documents WHERE type IN ('cash_in', 'cash_out') AND bank_date = (SELECT bank_date FROM bank_state)",
  frozenAccounts: "SELECT count(*) AS n FROM accounts WHERE status = 'frozen'",
  loansToReview: "SELECT count(*) AS n FROM loan_applications WHERE status = 'manual_review'",
  overdueLoans: "SELECT count(DISTINCT loan_id) AS n FROM loan_schedule WHERE status = 'overdue'",
  openFraudCases: "SELECT count(*) AS n FROM fraud_cases WHERE status = 'open'",
  users: 'SELECT count(*) AS n FROM users',
  blockedUsers: "SELECT count(*) AS n FROM users WHERE status = 'blocked'",
  failedLoginsDay:
    "SELECT count(*) AS n FROM audit_log WHERE action = 'auth.login' AND result = 'failure' AND at > UTC_TIMESTAMP(3) - INTERVAL 1 DAY"
};

/** @param {keyof typeof COUNTERS} name */
export async function count(name) {
  return (await query(COUNTERS[name])).rows[0].n;
}

/** Первые анкеты в очереди на проверку. */
export async function submittedKyc(limit = 5) {
  return (
    await query(
      `SELECT id, last_name, first_name, created_at FROM clients WHERE kyc_status = 'submitted' ORDER BY id LIMIT ?`,
      [limit]
    )
  ).rows;
}

/** Первые заявки на кредит, ждущие специалиста. */
export async function loansToReview(limit = 5) {
  return (
    await query(
      `SELECT a.id, a.amount, a.score, c.last_name, c.first_name FROM loan_applications a JOIN clients c ON c.id = a.client_id
     WHERE a.status = 'manual_review' ORDER BY a.id LIMIT ?`,
      [limit]
    )
  ).rows;
}

/** Первые задержанные переводы. */
export async function openFraudCases(limit = 5) {
  return (
    await query(
      `SELECT f.id, f.score, f.amount_byn, u.login FROM fraud_cases f JOIN users u ON u.id = f.user_id WHERE f.status = 'open' ORDER BY f.id LIMIT ?`,
      [limit]
    )
  ).rows;
}

/** Последние события журнала. */
export async function recentAuditEvents(limit = 6) {
  return (
    await query(
      `SELECT a.at, a.action, a.result, u.login FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ?`,
      [limit]
    )
  ).rows;
}
