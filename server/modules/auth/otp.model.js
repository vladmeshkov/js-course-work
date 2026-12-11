/* Одноразовые коды подтверждения операций (хранится только хэш кода). */

/** Аннулирует неиспользованные коды той же операции. */
export async function revoke(db, userId, purpose) {
  await db.query(
    'UPDATE otp_codes SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND purpose = ? AND used_at IS NULL',
    [userId, purpose]
  );
}

/** Сохраняет хэш кода, сам код в базе не хранится. */
export async function insert(db, { userId, purpose, codeHash, ttlMinutes }) {
  await db.query(
    `INSERT INTO otp_codes (user_id, purpose, code_hash, expires_at)
     VALUES (?, ?, ?, UTC_TIMESTAMP(3) + INTERVAL ? MINUTE)`,
    [userId, purpose, codeHash, ttlMinutes]
  );
}

/** Последний действующий код операции, заблокированный до конца транзакции. */
export async function lockActive(db, userId, purpose) {
  const { rows } = await db.query(
    `SELECT id, code_hash, attempts FROM otp_codes
     WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [userId, purpose]
  );
  return rows[0];
}

/** Срок и попытки действующего кода операции (без блокировки, для показа клиенту). */
export async function findActive(db, userId, purpose) {
  const { rows } = await db.query(
    `SELECT attempts, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at) AS seconds_left FROM otp_codes
     WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
     ORDER BY id DESC LIMIT 1`,
    [userId, purpose]
  );
  return rows[0];
}

/** Неверная попытка - счётчик растёт, код гасится, если попыток больше не осталось. */
export async function registerAttempt(db, id, attempts, exhausted) {
  await db.query('UPDATE otp_codes SET used_at = IF(?, UTC_TIMESTAMP(3), NULL), attempts = ? WHERE id = ?', [
    exhausted,
    attempts,
    id
  ]);
}

/** Код одноразовый, после ввода помечается использованным. */
export async function markUsed(db, id) {
  await db.query('UPDATE otp_codes SET used_at = UTC_TIMESTAMP(3) WHERE id = ?', [id]);
}
