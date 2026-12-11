import { query } from '../../db/pool.js';
import { likePattern } from '../../shared/validate.js';

/** @typedef {{id:number, login:string, role_code:string, role_name:string, status:string, failed_attempts:number, locked_until:Date|null, session_version:number}} UserRow */

// Хэша пароля и секрета TOTP здесь нет - эта строка лежит в req.user весь запрос.
// Секреты отдельно отдаёт findSecrets.
const SELECT_USER = `
  SELECT u.id, u.login, u.status, u.failed_attempts, u.locked_until, u.totp_enabled, u.last_login_at, u.notify_email, u.session_version,
         r.code AS role_code, r.name AS role_name,
         (SELECT COALESCE(JSON_ARRAYAGG(rp.permission_code), JSON_ARRAY()) FROM role_permissions rp WHERE rp.role_id = r.id) AS permissions
  FROM users u JOIN roles r ON r.id = u.role_id`;

/** @returns {Promise<UserRow | undefined>} */
export async function findByLogin(login) {
  const { rows } = await query(`${SELECT_USER} WHERE u.login = ?`, [login]);
  return rows[0];
}

/** @param {{query: Function}} [db] в транзакции с FOR UPDATE строка пользователя блокируется */
export async function findById(id, db = { query }, { lock = false } = {}) {
  const { rows } = await db.query(`${SELECT_USER} WHERE u.id = ?${lock ? ' FOR UPDATE OF u' : ''}`, [id]);
  return rows[0];
}

/**
 * Блокирует строку пользователя до конца транзакции - проверки лимитов одного пользователя
 * (число счетов, карт) идут по очереди, параллельные запросы их не обходят.
 */
export async function lock(db, id) {
  await db.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [id]);
}

/**
 * Секреты пользователя для проверки пароля и второго фактора.
 * @returns {Promise<{password_hash:string, totp_secret_enc:string|null, totp_last_step:number|null} | undefined>}
 */
export async function findSecrets(id) {
  const { rows } = await query('SELECT password_hash, totp_secret_enc, totp_last_step FROM users WHERE id = ?', [id]);
  return rows[0];
}

/** @param {{query: Function}} db */
export async function create(db, { login, passwordHash, roleCode }) {
  const { insertId } = await db.query(
    `INSERT INTO users (login, password_hash, role_id)
     VALUES (?, ?, (SELECT id FROM roles WHERE code = ?))`,
    [login, passwordHash, roleCode]
  );
  return insertId;
}

/** Неудачный вход. После maxAttempts подряд учётка блокируется на lockMinutes. */
export async function registerFailedLogin(id, maxAttempts, lockMinutes) {
  await query(
    // MySQL вычисляет SET слева направо, поэтому locked_until считается по прежнему значению счётчика
    `UPDATE users SET locked_until = CASE WHEN failed_attempts + 1 >= ? THEN UTC_TIMESTAMP(3) + INTERVAL ? MINUTE ELSE locked_until END,
       failed_attempts = failed_attempts + 1
     WHERE id = ?`,
    [maxAttempts, lockMinutes, id]
  );
}

/** Удачный вход сбрасывает счётчик ошибок. */
export async function registerSuccessfulLogin(id) {
  await query(
    'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(3) WHERE id = ?',
    [id]
  );
}

export async function setStatus(id, status, db = { query }) {
  await db.query('UPDATE users SET status = ? WHERE id = ?', [status, id]);
}

/** Снимает блокировку администратора и временную блокировку после неудачных входов. */
export async function unlock(id, db = { query }) {
  await db.query("UPDATE users SET status = 'active', failed_attempts = 0, locked_until = NULL WHERE id = ?", [id]);
}

export async function setNotifyEmail(id, value) {
  await query('UPDATE users SET notify_email = ? WHERE id = ?', [value, id]);
}

// список пользователей у администратора не постраничный - показываются первые USERS_LIMIT
const USERS_LIMIT = 300;

/** Пользователи для администратора - поиск по логину или фамилии клиента, фильтр по роли. */
export async function search({ q = '', role = '' } = {}) {
  const params = [];
  const where = [];
  if (q) {
    params.push(likePattern(q.toLowerCase()), likePattern(q.toLowerCase()));
    where.push('(lower(u.login) LIKE ? OR lower(c.last_name) LIKE ?)');
  }
  if (role) {
    params.push(role);
    where.push('r.code = ?');
  }
  params.push(USERS_LIMIT);
  const { rows } = await query(
    `SELECT u.id, u.login, u.status, u.last_login_at, u.created_at, r.code AS role_code, r.name AS role_name,
            IF(u.locked_until > UTC_TIMESTAMP(3), u.locked_until, NULL) AS locked_until,
            c.last_name, c.first_name
     FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN clients c ON c.user_id = u.id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.id LIMIT ?`,
    params
  );
  return rows;
}

export async function listRoles() {
  return (await query('SELECT code, name FROM roles ORDER BY id')).rows;
}

export async function setRole(id, roleCode, db = { query }) {
  await db.query('UPDATE users SET role_id = (SELECT id FROM roles WHERE code = ?) WHERE id = ?', [roleCode, id]);
}

/** Дата регистрации, нужна антифроду. */
export async function createdAt(id) {
  const { rows } = await query('SELECT created_at FROM users WHERE id = ?', [id]);
  return rows[0]?.created_at ?? null;
}

/** Новый пароль завершает прежние сессии - версия сессий растёт. */
export async function setPasswordHash(db, id, passwordHash) {
  await db.query('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', [
    passwordHash,
    id
  ]);
  const { rows } = await db.query('SELECT session_version FROM users WHERE id = ?', [id]);
  return rows[0].session_version;
}

export async function setLogin(db, id, login) {
  await db.query('UPDATE users SET login = ? WHERE id = ?', [login, id]);
}
