import { query } from '../../db/pool.js';

/* Случаи антифрода - задержанные и отмеченные переводы клиентам банка и в другие банки. */

// случай связан либо с переводом клиенту банка (intent_id), либо с переводом в другой банк (interbank_id)
const CASE_SELECT = `
  SELECT f.*, u.login, COALESCE(t.fee, ib.fee) AS fee, t.kind, COALESCE(t.amount, ib.amount) AS amount, COALESCE(t.comment, ib.purpose) AS comment,
         COALESCE(fa.iban, iba.iban) AS from_iban, COALESCE(ta.iban, ib.counterparty_iban) AS to_iban,
         COALESCE(fa.currency, iba.currency) AS currency, (f.interbank_id IS NOT NULL) AS interbank, ib.counterparty_name
  FROM fraud_cases f JOIN users u ON u.id = f.user_id
  LEFT JOIN transfer_intents t ON t.id = f.intent_id LEFT JOIN accounts fa ON fa.id = t.from_account_id LEFT JOIN accounts ta ON ta.id = t.to_account_id
  LEFT JOIN interbank_transfers ib ON ib.id = f.interbank_id LEFT JOIN accounts iba ON iba.id = ib.account_id`;

/** MySQL отдаёт boolean как 0/1 */
const withFlag = (r) => r && { ...r, interbank: Boolean(r.interbank) };

/**
 * Новый случай антифрода.
 * @param {{query: Function}} db
 * @param {{intentId?:string, interbankId?:number, userId:number, amountByn:number}} target
 * @param {{score:number, reasons:any[], decision:string, status:string, special:boolean}} risk
 */
export async function insertCase(db, target, risk) {
  const { insertId } = await db.query(
    `INSERT INTO fraud_cases (intent_id, interbank_id, user_id, score, reasons, decision, status, special_control, amount_byn)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      target.intentId ?? null,
      target.interbankId ?? null,
      target.userId,
      risk.score,
      JSON.stringify(risk.reasons),
      risk.decision,
      risk.status,
      risk.special,
      target.amountByn
    ]
  );
  return (await db.query('SELECT * FROM fraud_cases WHERE id = ?', [insertId])).rows[0];
}

/** Открытые случаи, очередь специалиста. */
export async function listOpen(db = { query }) {
  const { rows } = await db.query(`${CASE_SELECT} WHERE f.status = 'open' ORDER BY f.id`);
  return rows.map(withFlag);
}

export async function findCase(id, db = { query }) {
  const { rows } = await db.query(`${CASE_SELECT} WHERE f.id = ?`, [id]);
  return withFlag(rows[0]);
}

export async function lockCase(db, id) {
  return (await db.query('SELECT * FROM fraud_cases WHERE id = ? FOR UPDATE', [id])).rows[0];
}

/** Закрывает случай с решением и комментарием специалиста. */
export async function closeCase(db, id, { status, officerId, comment }) {
  await db.query(
    'UPDATE fraud_cases SET status = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(3), comment = ? WHERE id = ?',
    [status, officerId, comment, id]
  );
}

/** Операции особого контроля, последние сначала. */
export async function listSpecialControl(limit) {
  const { rows } = await query(
    `SELECT f.id, f.created_at, f.amount_byn, f.score, f.status, u.login
     FROM fraud_cases f JOIN users u ON u.id = f.user_id WHERE f.special_control ORDER BY f.id DESC LIMIT ?`,
    [limit]
  );
  return rows;
}
