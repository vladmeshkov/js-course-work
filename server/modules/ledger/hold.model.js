/*
 * Холды - суммы, зарезервированные на счёте до проведения операции (перевод на проверке, платёж в клиринге).
 * Сумма активных холдов уменьшает доступный остаток (accountModel.heldAmount).
 * Статусы - active -> captured (операция проведена) или released (резерв снят).
 */

/**
 * @param {{query: Function}} db
 * @param {{accountId:number, amount:number, intentId?:string}} hold
 * @returns {Promise<number>} id холда
 */
export async function create(db, { accountId, amount, intentId = null }) {
  const { insertId } = await db.query('INSERT INTO holds (account_id, amount, intent_id) VALUES (?, ?, ?)', [
    accountId,
    amount,
    intentId
  ]);
  return insertId;
}

/** Закрывает холд - captured (деньги списаны) или released (резерв снят). */
export async function close(db, id, status) {
  await db.query('UPDATE holds SET status = ?, closed_at = UTC_TIMESTAMP(3) WHERE id = ?', [status, id]);
}

/** Закрывает активный холд заявки на перевод клиенту банка. */
export async function closeForIntent(db, intentId, status) {
  await db.query(
    "UPDATE holds SET status = ?, closed_at = UTC_TIMESTAMP(3) WHERE intent_id = ? AND status = 'active'",
    [status, intentId]
  );
}

/** Привязывает холд к документу, которым проведено списание. */
export async function attachDocument(db, id, documentId) {
  await db.query('UPDATE holds SET document_id = ? WHERE id = ?', [documentId, id]);
}
