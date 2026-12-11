import { pool } from '../../db/pool.js';

/*
 * Служебные запросы восстановления из копии. Журнал аудита неизменяем, поэтому перед восстановлением
 * он копируется во временную таблицу, а после восстановления новые записи возвращаются.
 */

export async function keepAuditLog() {
  await pool.query('DROP TABLE IF EXISTS audit_log_keep');
  await pool.query('CREATE TABLE audit_log_keep AS SELECT * FROM audit_log');
}

/** Возвращает записи журнала, которых нет в восстановленной базе. */
export async function returnNewAuditRecords() {
  await pool.query(
    'INSERT INTO audit_log SELECT * FROM audit_log_keep WHERE id > (SELECT max_id FROM (SELECT COALESCE(MAX(id), 0) AS max_id FROM audit_log) m) ORDER BY id'
  );
}

/** Убирает временную копию журнала после восстановления. */
export async function dropAuditLogCopy() {
  await pool.query('DROP TABLE IF EXISTS audit_log_keep');
}

/** Завершает все сессии пользователей. */
export async function deleteSessions() {
  await pool.query('DELETE FROM sessions');
}
