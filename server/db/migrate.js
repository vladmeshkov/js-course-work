import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../config/index.js';
import { pool } from './pool.js';
import { authOptions } from './security.js';

const sqlDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db/sql');

const sqlFiles = async () => (await readdir(sqlDir)).filter((f) => f.endsWith('.sql')).sort();

/** SQL-файлы из db/sql, ещё не применённые к базе. Сервер по ним понимает, что база отстала от кода. */
export async function pendingMigrations() {
  const done = await pool
    .query('SELECT file_name FROM schema_migrations')
    .then((r) => new Set(r.rows.map((row) => row.file_name)))
    .catch(() => new Set());
  return (await sqlFiles()).filter((f) => !done.has(f));
}

/**
 * Применяет по порядку SQL-файлы из db/sql, которые ещё не применялись.
 * В MySQL команды определения схемы (DDL) не откатываются транзакцией.
 * Поэтому файл отмечается применённым только после того, как выполнился целиком.
 * @returns {Promise<string[]>} имена применённых файлов
 */
export async function migrate() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    file_name VARCHAR(120) NOT NULL PRIMARY KEY,
    applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  )`);
  const done = new Set((await pool.query('SELECT file_name FROM schema_migrations')).rows.map((r) => r.file_name));
  const files = await sqlFiles();
  const applied = [];
  // файл содержит несколько команд (в том числе триггеры), поэтому отдельное соединение с multipleStatements
  const connection = await mysql.createConnection({
    uri: config.databaseUrl,
    ...authOptions(config.databaseUrl),
    multipleStatements: true,
    charset: 'utf8mb4'
  });
  try {
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(sqlDir, file), 'utf8');
      try {
        await connection.query(sql);
        await connection.query('INSERT INTO schema_migrations (file_name) VALUES (?)', [file]);
        applied.push(file);
      } catch (error) {
        if (error.errno === 1419) {
          // двоичный журнал MySQL включён, а создавать триггеры обычному пользователю не разрешено
          throw new Error(
            `Ошибка в ${file}: MySQL не разрешает создавать триггеры. Выполните под root: ` +
              'SET GLOBAL log_bin_trust_function_creators = 1; ' +
              'и добавьте log_bin_trust_function_creators=1 в раздел [mysqld] файла my.ini, чтобы настройка пережила перезапуск',
            { cause: error }
          );
        }
        throw new Error(`Ошибка в ${file}: ${error.message}`, { cause: error });
      }
    }
  } finally {
    await connection.end();
  }
  return applied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const applied = await migrate();
  console.log(applied.length ? `Применено миграций: ${applied.length}` : 'База в актуальном состоянии');
  await pool.end();
}
