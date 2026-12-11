// SQL анкет клиентов. Паспорт и идентификационный номер приходят сюда уже зашифрованными.
import { query } from '../../db/pool.js';

/** Анкета клиента. Паспорт и идентификационный номер приходят уже зашифрованными. */
export async function create(db, c) {
  const { insertId } = await db.query(
    `INSERT INTO clients (user_id, last_name, first_name, patronymic, birth_date, phone, email,
                          id_number_enc, id_number_hash, passport_enc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.userId,
      c.lastName,
      c.firstName,
      c.patronymic || null,
      c.birthDate,
      c.phone,
      c.email || null,
      c.idNumberEnc,
      c.idNumberHash,
      c.passportEnc
    ]
  );
  return insertId;
}

export async function findByUserId(userId) {
  const { rows } = await query(
    `SELECT id, user_id, last_name, first_name, patronymic, birth_date, phone, email, kyc_status, kyc_comment
     FROM clients WHERE user_id = ?`,
    [userId]
  );
  return rows[0];
}

/** Не зарегистрирован ли уже человек с таким идентификационным номером. */
export async function existsByIdHash(hash) {
  const { rowCount } = await query('SELECT 1 FROM clients WHERE id_number_hash = ?', [hash]);
  return rowCount > 0;
}

/**
 * Освобождает хэш идентификационного номера отклонённой анкеты, чтобы с этим номером можно было подать новую.
 * Столбец NOT NULL и уникальный, поэтому вместо хэша ставится заглушка с id анкеты. Сам номер остаётся зашифрованным.
 */
export async function releaseIdNumber(db, clientId) {
  await db.query("UPDATE clients SET id_number_hash = CONCAT('rejected:', id) WHERE id = ?", [clientId]);
}

export async function setKycStatus(db, clientId, status, comment = null) {
  await db.query('UPDATE clients SET kyc_status = ?, kyc_comment = ? WHERE id = ?', [status, comment, clientId]);
}

/** Анкеты по статусу проверки, для очереди сотрудника. */
export async function listByKycStatus(status) {
  const { rows } = await query(
    `SELECT c.id, c.last_name, c.first_name, c.patronymic, c.birth_date, c.phone, c.created_at, u.login
     FROM clients c JOIN users u ON u.id = c.user_id WHERE c.kyc_status = ? ORDER BY c.id`,
    [status]
  );
  return rows;
}

/** Полная анкета с логином, для сотрудника. */
export async function findFull(id) {
  const { rows } = await query(`SELECT c.*, u.login FROM clients c JOIN users u ON u.id = c.user_id WHERE c.id = ?`, [
    id
  ]);
  return rows[0];
}

/** Зарегистрирован ли клиент не раньше чем days дней назад (правило антифрода «новый клиент»). */
export async function isRegisteredWithin(clientId, days, db = { query }) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM clients WHERE id = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL ? DAY',
    [clientId, days]
  );
  return rowCount > 0;
}

/** Пользователь (учётная запись) клиента. */
export async function userIdOf(clientId, db = { query }) {
  return (await db.query('SELECT user_id FROM clients WHERE id = ?', [clientId])).rows[0]?.user_id ?? null;
}

/** Блокирует строку клиента до конца транзакции. */
export async function lock(db, clientId) {
  return (await db.query('SELECT id, user_id, kyc_status FROM clients WHERE id = ? FOR UPDATE', [clientId])).rows[0];
}

/** Контакты клиента - телефон и почта. */
export async function setContacts(db, clientId, { phone, email }) {
  await db.query('UPDATE clients SET phone = ?, email = ? WHERE id = ?', [phone, email, clientId]);
}

/** Дата подачи анкеты (с какого времени человек клиент банка). */
export async function since(clientId) {
  const { rows } = await query('SELECT created_at FROM clients WHERE id = ?', [clientId]);
  return rows[0]?.created_at ?? null;
}

export async function existsByPhone(phone) {
  const { rows } = await query('SELECT 1 FROM clients WHERE phone = ? LIMIT 1', [phone]);
  return rows.length > 0;
}
