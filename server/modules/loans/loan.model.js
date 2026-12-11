import { query, setClause } from '../../db/pool.js';

// SQL кредитов - продукты, заявки, договоры и график платежей. Суммы в копейках.

export async function listProducts(db = { query }) {
  const { rows } = await db.query('SELECT * FROM loan_products WHERE active ORDER BY id');
  return rows;
}

export async function findProduct(id, db = { query }) {
  const { rows } = await db.query('SELECT * FROM loan_products WHERE id = ? AND active', [id]);
  return rows[0];
}

/** Заявка вместе с анкетными данными и результатом скоринга. */
export async function insertApplication(db, a) {
  const { insertId } = await db.query(
    `INSERT INTO loan_applications (client_id, product_id, target_account_id, amount, term_months, schedule_type, rate_percent,
       income, obligations, experience_months, dependents, first_payment, dti_percent, score, scoring_notes, status, decision_comment, pd_percent, model_version)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      a.clientId,
      a.productId,
      a.targetAccountId,
      a.amount,
      a.termMonths,
      a.scheduleType,
      a.rate,
      a.income,
      a.obligations,
      a.experienceMonths,
      a.dependents,
      a.firstPayment,
      a.dti,
      a.score,
      JSON.stringify(a.notes),
      a.status,
      a.comment ?? null,
      a.pdPercent ?? null,
      a.modelVersion ?? null
    ]
  );
  return findApplication(insertId, db);
}

const APP_SELECT = `
  SELECT a.*, p.name AS product_name, c.last_name, c.first_name, c.patronymic, c.birth_date
  FROM loan_applications a JOIN loan_products p ON p.id = a.product_id JOIN clients c ON c.id = a.client_id`;

export async function findApplication(id, db = { query }) {
  const { rows } = await db.query(`${APP_SELECT} WHERE a.id = ?`, [id]);
  return rows[0];
}

/** Блокирует заявку, чтобы решение не приняли дважды. */
export async function lockApplication(db, id) {
  const { rows } = await db.query('SELECT * FROM loan_applications WHERE id = ? FOR UPDATE', [id]);
  return rows[0];
}

export async function listApplicationsByClient(clientId) {
  const { rows } = await query(`${APP_SELECT} WHERE a.client_id = ? ORDER BY a.id DESC`, [clientId]);
  return rows;
}

/** Заявки по статусу, для очереди специалиста. */
export async function listByStatus(status) {
  const { rows } = await query(`${APP_SELECT} WHERE a.status = ? ORDER BY a.id`, [status]);
  return rows;
}

/** Последние решения по заявкам (ручные и автоматические) с логином специалиста. */
export async function listDecided(limit = 30) {
  const { rows } = await query(
    `SELECT a.*, p.name AS product_name, c.last_name, c.first_name, c.patronymic, c.birth_date, u.login AS decided_login
     FROM loan_applications a JOIN loan_products p ON p.id = a.product_id JOIN clients c ON c.id = a.client_id
     LEFT JOIN users u ON u.id = a.decided_by
     WHERE a.status IN ('approved', 'rejected', 'signed')
     ORDER BY COALESCE(a.decided_at, a.created_at) DESC, a.id DESC LIMIT ?`,
    [limit]
  );
  return rows;
}

/** Ежемесячные платежи клиента по действующим кредитам банка - ближайший неоплаченный платёж каждого кредита. */
export async function monthlyPaymentsInBank(clientId) {
  const { rows } = await query(
    `SELECT COALESCE(SUM(s.principal + s.interest), 0) AS total
     FROM loans l JOIN loan_schedule s ON s.id = (
       SELECT s2.id FROM loan_schedule s2 WHERE s2.loan_id = l.id AND s2.status IN ('planned', 'overdue') ORDER BY s2.no LIMIT 1)
     WHERE l.client_id = ? AND l.status = 'active'`,
    [clientId]
  );
  return Number(rows[0].total);
}

/** Кредитная история клиента в банке - заявки по статусам, действующие кредиты, долг и просроченные платежи. */
export async function clientCreditHistory(clientId, exceptApplicationId) {
  const apps = await query(
    'SELECT status, COUNT(*) AS n FROM loan_applications WHERE client_id = ? AND id <> ? GROUP BY status',
    [clientId, exceptApplicationId]
  );
  const loans = await query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'closed'), 0) AS closed,
       COALESCE(SUM(CASE WHEN status = 'active' THEN principal_balance ELSE 0 END), 0) AS debt
     FROM loans WHERE client_id = ?`,
    [clientId]
  );
  const overdue = await query(
    `SELECT COUNT(*) AS now_overdue,
       (SELECT COUNT(*) FROM loan_schedule s2 JOIN loans l2 ON l2.id = s2.loan_id
        WHERE l2.client_id = ? AND s2.status = 'paid' AND s2.paid_date > s2.due_date) AS paid_late
     FROM loan_schedule s JOIN loans l ON l.id = s.loan_id WHERE l.client_id = ? AND s.status = 'overdue'`,
    [clientId, clientId]
  );
  return {
    applications: Object.fromEntries(apps.rows.map((r) => [r.status, Number(r.n)])),
    loans: {
      total: Number(loans.rows[0].total),
      active: Number(loans.rows[0].active),
      closed: Number(loans.rows[0].closed),
      debt: Number(loans.rows[0].debt)
    },
    overdueNow: Number(overdue.rows[0].now_overdue),
    paidLate: Number(overdue.rows[0].paid_late)
  };
}

/** Решение специалиста по заявке. */
export async function decideApplication(db, id, { status, comment, userId }) {
  await db.query(
    'UPDATE loan_applications SET status = ?, decision_comment = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(3) WHERE id = ?',
    [status, comment, userId, id]
  );
}

export async function setApplicationStatus(db, id, status) {
  await db.query('UPDATE loan_applications SET status = ? WHERE id = ?', [status, id]);
}

// Долг на старте равен сумме кредита, а проценты считаются с даты выдачи (last_paid_date).
export async function insertLoan(db, l) {
  const { insertId } = await db.query(
    `INSERT INTO loans (application_id, client_id, account_id, payout_account_id, amount, rate_percent, term_months,
       schedule_type, opened_date, principal_balance, last_paid_date)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      l.applicationId,
      l.clientId,
      l.accountId,
      l.payoutAccountId,
      l.amount,
      l.rate,
      l.termMonths,
      l.scheduleType,
      l.openedDate,
      l.amount,
      l.openedDate
    ]
  );
  return (await db.query('SELECT * FROM loans WHERE id = ?', [insertId])).rows[0];
}

/** Строки графика платежей нового кредита. */
export async function insertInstallments(db, loanId, rows) {
  for (const r of rows) {
    await db.query('INSERT INTO loan_schedule (loan_id, no, due_date, principal, interest) VALUES (?, ?, ?, ?, ?)', [
      loanId,
      r.no,
      r.dueDate,
      r.principal,
      r.interest
    ]);
  }
}

/** Кредиты клиента с датой ближайшего платежа, активные сверху. */
export async function listLoansByClient(clientId) {
  const { rows } = await query(
    `SELECT l.*, (SELECT min(due_date) FROM loan_schedule s WHERE s.loan_id = l.id AND s.status IN ('planned', 'overdue')) AS next_due
     FROM loans l WHERE l.client_id = ? ORDER BY (l.status = 'active') DESC, l.id DESC`,
    [clientId]
  );
  return rows;
}

export async function findLoanForClient(id, clientId, db = { query }) {
  const { rows } = await db.query('SELECT * FROM loans WHERE id = ? AND client_id = ?', [id, clientId]);
  return rows[0];
}

export async function lockLoan(db, id) {
  const { rows } = await db.query('SELECT * FROM loans WHERE id = ? FOR UPDATE', [id]);
  return rows[0];
}

/** График платежей без отменённых строк. */
export async function schedule(loanId, db = { query }) {
  const { rows } = await db.query(
    "SELECT * FROM loan_schedule WHERE loan_id = ? AND status <> 'cancelled' ORDER BY no",
    [loanId]
  );
  return rows;
}

// Все действующие кредиты для закрытия дня, под блокировкой - клиент не погасит кредит посреди обработки.
export async function lockActiveLoans(db) {
  const { rows } = await db.query(
    "SELECT l.*, (SELECT user_id FROM clients c WHERE c.id = l.client_id) AS user_id FROM loans l WHERE l.status = 'active' ORDER BY l.id FOR UPDATE OF l"
  );
  return rows;
}

/** Платежи, срок которых наступил. Блокируются до конца закрытия дня. */
export async function dueInstallments(db, loanId, date) {
  const { rows } = await db.query(
    "SELECT * FROM loan_schedule WHERE loan_id = ? AND status IN ('planned', 'overdue') AND due_date <= ? ORDER BY no FOR UPDATE",
    [loanId, date]
  );
  return rows;
}

const INSTALLMENT_FIELDS = ['status', 'paid_date', 'penalty', 'penalty_from'];
const LOAN_FIELDS = ['principal_balance', 'last_paid_date', 'status', 'closed_date'];

/** Отметка платежа графика - меняются только столбцы из INSTALLMENT_FIELDS. */
export async function markInstallment(db, id, fields) {
  const set = setClause(fields, INSTALLMENT_FIELDS);
  await db.query(`UPDATE loan_schedule SET ${set.sql} WHERE id = ?`, [...set.values, id]);
}

/** Изменение кредита - меняются только столбцы из LOAN_FIELDS. */
export async function updateLoan(db, id, fields) {
  const set = setClause(fields, LOAN_FIELDS);
  await db.query(`UPDATE loans SET ${set.sql} WHERE id = ?`, [...set.values, id]);
}

// При полном погашении будущие платежи не удаляются, а отменяются - в истории видно, что они были.
export async function cancelPlanned(db, loanId) {
  await db.query(
    "UPDATE loan_schedule SET status = 'cancelled' WHERE loan_id = ? AND status IN ('planned', 'overdue')",
    [loanId]
  );
}

// После частичного погашения неоплаченная часть графика строится заново, старые строки не нужны.
export async function deletePlanned(db, loanId) {
  await db.query("DELETE FROM loan_schedule WHERE loan_id = ? AND status = 'planned'", [loanId]);
}

/** Платежи, до даты которых осталось не больше 3 дней и о которых ещё не напоминали. */
export async function installmentsToRemind(db, date) {
  const { rows } = await db.query(
    `SELECT s.id, s.loan_id, s.due_date, s.principal, s.interest, c.user_id
     FROM loan_schedule s JOIN loans l ON l.id = s.loan_id JOIN clients c ON c.id = l.client_id
     WHERE s.status = 'planned' AND NOT s.reminded AND l.status = 'active' AND s.due_date > ? AND s.due_date <= DATE_ADD(?, INTERVAL 3 DAY)
     ORDER BY s.id`,
    [date, date]
  );
  return rows;
}

/** Напоминание о платеже уже отправлено. */
export async function markReminded(db, installmentId) {
  await db.query('UPDATE loan_schedule SET reminded = true WHERE id = ?', [installmentId]);
}
