import { query } from '../../db/pool.js';
import { INTENT_TTL_MINUTES } from './transfer.model.js';

/* Межбанковские переводы, банки-корреспонденты и клиринговые пакеты. */

const WITH_BANK =
  'SELECT t.*, b.name AS bank_name FROM interbank_transfers t JOIN external_banks b ON b.code = t.bank_code';

export async function listBanks(db = { query }) {
  return (await db.query('SELECT * FROM external_banks ORDER BY name')).rows;
}

export async function findBank(code, db = { query }) {
  return (await db.query('SELECT * FROM external_banks WHERE code = ?', [code])).rows[0];
}

export async function findById(id, db = { query }) {
  return (await db.query('SELECT * FROM interbank_transfers WHERE id = ?', [id])).rows[0];
}

/** Перевод пользователя с названием банка и счётом списания. */
export async function findForUser(userId, id, db = { query }) {
  const { rows } = await db.query(
    `SELECT t.*, b.name AS bank_name, a.iban AS from_iban FROM interbank_transfers t
     JOIN external_banks b ON b.code = t.bank_code JOIN accounts a ON a.id = t.account_id WHERE t.id = ? AND t.user_id = ?`,
    [id, userId]
  );
  return rows[0];
}

/** Блокирует строку перевода до конца транзакции. userId ограничивает поиск переводами пользователя. */
export async function lock(db, id, userId = null) {
  const { rows } =
    userId === null
      ? await db.query('SELECT * FROM interbank_transfers WHERE id = ? FOR UPDATE', [id])
      : await db.query('SELECT * FROM interbank_transfers WHERE id = ? AND user_id = ? FOR UPDATE', [id, userId]);
  return rows[0];
}

/**
 * Исходящий перевод в статусе pending_otp - ждёт кода подтверждения INTENT_TTL_MINUTES минут.
 * @returns {Promise<object>} созданная строка
 */
export async function insertOutgoing(db, t) {
  const { insertId } = await db.query(
    `INSERT INTO interbank_transfers (user_id, account_id, direction, bank_code, counterparty_name, counterparty_iban, amount, fee, purpose, status, expires_at,
                                      risk_score, risk_reasons, risk_decision, risk_special)
     VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?, 'pending_otp', UTC_TIMESTAMP(3) + INTERVAL ? MINUTE, ?, ?, ?, ?)`,
    [
      t.userId,
      t.accountId,
      t.bankCode,
      t.name,
      t.iban,
      t.amount,
      t.fee,
      t.purpose,
      INTENT_TTL_MINUTES,
      t.risk.score,
      JSON.stringify(t.risk.reasons),
      t.risk.decision,
      t.risk.special
    ]
  );
  return findById(insertId, db);
}

/** Входящий платёж из другого банка (уже проведён документом documentId). */
export async function insertIncoming(db, t) {
  const { insertId } = await db.query(
    `INSERT INTO interbank_transfers (user_id, account_id, direction, bank_code, counterparty_name, counterparty_iban, amount, purpose, status, document_id, sent_date)
     VALUES (?, ?, 'in', ?, ?, ?, ?, ?, 'sent', ?, (SELECT bank_date FROM bank_state))`,
    [t.operatorId, t.accountId, t.bankCode, t.name, t.iban, t.amount, t.purpose, t.documentId]
  );
  return insertId;
}

/** Новый статус; holdId задаётся, когда на счёте создан резерв. */
export async function setStatus(db, id, status, holdId) {
  if (holdId === undefined) await db.query('UPDATE interbank_transfers SET status = ? WHERE id = ?', [status, id]);
  else await db.query('UPDATE interbank_transfers SET status = ?, hold_id = ? WHERE id = ?', [status, holdId, id]);
}

/** Перевод ушёл в пакете клиринга. */
export async function markSent(db, id, { documentId, batchId, date }) {
  await db.query(
    "UPDATE interbank_transfers SET status = 'sent', document_id = ?, batch_id = ?, sent_date = ? WHERE id = ?",
    [documentId, batchId, date, id]
  );
}

/** Перевод вернулся или отклонён. */
export async function markRejected(db, id, reason, batchId = null) {
  await db.query(
    "UPDATE interbank_transfers SET status = 'rejected', reject_reason = ?, batch_id = COALESCE(?, batch_id) WHERE id = ?",
    [reason.slice(0, 300), batchId, id]
  );
}

/** Очередь клиринга, заблокированная до конца транзакции закрытия дня. */
export async function lockQueued(db) {
  return (
    await db.query(
      "SELECT * FROM interbank_transfers WHERE status = 'queued' AND direction = 'out' ORDER BY id FOR UPDATE"
    )
  ).rows;
}

/** Пакет клиринга за банковскую дату (создаётся один раз). */
export async function ensureBatch(db, date) {
  await db.query('INSERT INTO clearing_batches (bank_date) VALUES (?) ON DUPLICATE KEY UPDATE bank_date = bank_date', [
    date
  ]);
  return (await db.query('SELECT id FROM clearing_batches WHERE bank_date = ?', [date])).rows[0];
}

/** Итоги пакета после отправки. */
export async function updateBatch(db, id, { sent, rejected, total }) {
  await db.query('UPDATE clearing_batches SET transfers = ?, rejected = ?, total = ? WHERE id = ?', [
    sent,
    rejected,
    total,
    id
  ]);
}

export async function listBatches(limit = 20) {
  return (await query('SELECT * FROM clearing_batches ORDER BY bank_date DESC LIMIT ?', [limit])).rows;
}

/** Очередь на отправку для администратора. */
export async function listQueue() {
  return (
    await query(
      `SELECT t.id, t.amount, t.fee, t.counterparty_name, b.name AS bank_name, b.active FROM interbank_transfers t
     JOIN external_banks b ON b.code = t.bank_code WHERE t.status = 'queued' ORDER BY t.id`
    )
  ).rows;
}

/** Переводы клиента в другие банки, новые сверху. */
export async function listForUser(userId, limit = 30) {
  return (
    await query(`${WITH_BANK} WHERE t.user_id = ? AND t.direction = 'out' ORDER BY t.id DESC LIMIT ?`, [userId, limit])
  ).rows;
}

/** Был ли получателю с этим IBAN уже отправлен (или поставлен в очередь) платёж. */
export async function hasSentTo(userId, iban, db = { query }) {
  const { rowCount } = await db.query(
    "SELECT 1 FROM interbank_transfers WHERE user_id = ? AND direction = 'out' AND counterparty_iban = ? AND status IN ('queued', 'sent') LIMIT 1",
    [userId, iban]
  );
  return rowCount > 0;
}

/** Число исходящих переводов в другие банки за последние minutes минут. */
export async function countRecent(userId, minutes, db = { query }) {
  const {
    rows: [r]
  } = await db.query(
    "SELECT count(*) AS n FROM interbank_transfers WHERE user_id = ? AND direction = 'out' AND status <> 'cancelled' AND created_at > UTC_TIMESTAMP(3) - INTERVAL ? MINUTE",
    [userId, minutes]
  );
  return Number(r.n);
}

/** Входящий платёж по документу проводки (повтор регистрации с тем же ключом). */
export async function findIdByDocument(db, documentId) {
  const { rows } = await db.query('SELECT id FROM interbank_transfers WHERE document_id = ?', [documentId]);
  return rows[0]?.id ?? null;
}
