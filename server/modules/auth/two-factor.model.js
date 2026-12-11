import { query } from '../../db/pool.js';

/* Двухфакторная защита - секрет TOTP пользователя (зашифрован) и резервные коды (хэши). */

export async function enable(db, userId, secretEnc, step) {
  await db.query('UPDATE users SET totp_secret_enc = ?, totp_enabled = true, totp_last_step = ? WHERE id = ?', [
    secretEnc,
    step,
    userId
  ]);
}

/** Выключает 2FA и стирает секрет. */
export async function disable(db, userId) {
  await db.query('UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_last_step = NULL WHERE id = ?', [
    userId
  ]);
}

/**
 * Запоминает шаг принятого кода. Возвращает false, если этот или более поздний шаг уже использован:
 * так один код не проходит дважды, даже при двух одновременных входах.
 */
export async function acceptStep(userId, step) {
  const { rowCount } = await query(
    'UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)',
    [step, userId, step]
  );
  return rowCount === 1;
}

/** Заменяет резервные коды пользователя новыми (хэши). */
export async function replaceRecoveryCodes(db, userId, hashes) {
  await db.query('DELETE FROM recovery_codes WHERE user_id = ?', [userId]);
  for (const hash of hashes)
    await db.query('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)', [userId, hash]);
}

/** Гасит резервный код. Возвращает true, если код был действующим. */
export async function useRecoveryCode(userId, hash) {
  const { rowCount } = await query(
    'UPDATE recovery_codes SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
    [userId, hash]
  );
  return rowCount === 1;
}

/** Сколько резервных кодов ещё не использовано. */
export async function recoveryLeft(userId) {
  const { rows } = await query('SELECT count(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', [
    userId
  ]);
  return rows[0].n;
}
