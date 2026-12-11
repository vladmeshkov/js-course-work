/*
 * Документы и проводки двойной записи. Строки неизменяемы (триггеры в БД),
 * кроме статуса документа при сторнировании.
 */

/** id документа с ключом идемпотентности, если он уже проведён. */
export async function findIdByKey(db, idempotencyKey) {
  const { rows } = await db.query('SELECT id FROM documents WHERE idempotency_key = ?', [idempotencyKey]);
  return rows[0]?.id ?? null;
}

/** @returns {Promise<number>} id документа */
export async function insertDocument(db, { type, idempotencyKey, initiatedBy, bankDate, description, reversesId }) {
  const { insertId } = await db.query(
    `INSERT INTO documents (type, idempotency_key, initiated_by, bank_date, description, reverses_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [type, idempotencyKey, initiatedBy, bankDate, description, reversesId]
  );
  return insertId;
}

/** Одна проводка документа - Дт, Кт, сумма. */
export async function insertPosting(db, documentId, { debit, credit, amount, currency }, bankDate) {
  await db.query(
    `INSERT INTO postings (document_id, debit_account_id, credit_account_id, amount, currency, bank_date)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [documentId, debit, credit, amount, currency, bankDate]
  );
}

/** Блокирует документ перед сторно, чтобы не сторнировать дважды. */
export async function lockDocument(db, id) {
  return (await db.query('SELECT id, status FROM documents WHERE id = ? FOR UPDATE', [id])).rows[0];
}

/** Проводки документа, из них строится сторно. */
export async function postingsOf(db, documentId) {
  return (
    await db.query('SELECT debit_account_id, credit_account_id, amount, currency FROM postings WHERE document_id = ?', [
      documentId
    ])
  ).rows;
}

export async function markReversed(db, id) {
  await db.query("UPDATE documents SET status = 'reversed' WHERE id = ?", [id]);
}

/**
 * Остаток счёта по проводкам - обороты по кредиту минус обороты по дебету.
 * @param {string} [before] только проводки раньше этой банковской даты (входящий остаток выписки)
 */
export async function balanceFromPostings(db, accountId, before = null) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN credit_account_id = ? THEN amount ELSE -amount END), 0) AS balance
     FROM postings WHERE (credit_account_id = ? OR debit_account_id = ?) AND (? IS NULL OR bank_date < ?)`,
    [accountId, accountId, accountId, before, before]
  );
  return Number(rows[0].balance);
}

/** Проводки по счёту за период (даты включительно) со знаком - зачисление положительное, списание отрицательное. */
export async function postingsForPeriod(db, accountId, from, to) {
  const { rows } = await db.query(
    `SELECT p.id, p.bank_date, d.type, d.description, CASE WHEN p.credit_account_id = ? THEN p.amount ELSE -p.amount END AS signed
     FROM postings p JOIN documents d ON d.id = p.document_id
     WHERE (p.credit_account_id = ? OR p.debit_account_id = ?) AND p.bank_date >= ? AND p.bank_date <= ? ORDER BY p.id`,
    [accountId, accountId, accountId, from, to]
  );
  return rows;
}

/** Сумма остатков всех счетов по валютам. */
export async function netByCurrency(db) {
  const { rows } = await db.query(
    'SELECT currency, SUM(balance) AS net FROM accounts GROUP BY currency ORDER BY currency'
  );
  return rows.map((r) => ({ currency: r.currency, net: Number(r.net) }));
}
