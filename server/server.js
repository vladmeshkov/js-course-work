// Точка входа - проверяет базу, зачисляет стартовые деньги банка, запускает HTTP или HTTPS
// и фоновые задачи (очередь писем, резервные копии).
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { pool } from './db/pool.js';
import { pendingMigrations } from './db/migrate.js';
import { scheduleBackups } from './modules/admin/backup.service.js';
import { scheduleOutbox, verify as verifyMail } from './modules/notifications/mail.service.js';
import { ensureFunded } from './modules/ledger/liquidity.service.js';

/** Подсказки для частых ошибок подключения к MySQL. */
const DB_HINTS = {
  ER_ACCESS_DENIED_ERROR:
    "MySQL не принимает логин или пароль из DATABASE_URL в .env. Под root выполните CREATE USER 'taler'@'localhost' IDENTIFIED BY 'taler' или поправьте пароль в .env.",
  ER_BAD_DB_ERROR:
    "База из DATABASE_URL не создана. Под root выполните CREATE DATABASE talerbank и GRANT ALL ON talerbank.* TO 'taler'@'localhost'.",
  ECONNREFUSED: 'MySQL не запущен или слушает другой порт. Запустите службу MySQL (MySQL84 в «Службах» Windows).',
  ER_NO_SUCH_TABLE: 'Таблицы не созданы. Выполните npm run db:migrate и npm run db:seed.'
};

/** Перед запуском проверяем, что база доступна и все миграции применены. */
async function checkDatabase() {
  try {
    await pool.query('SELECT 1 FROM users LIMIT 1');
  } catch (error) {
    const url = config.databaseUrl.replace(/:[^:@/]*@/, ':***@');
    console.error(`Не удалось подключиться к базе ${url}`);
    console.error(`${error.code ?? ''} ${error.message}`.trim());
    if (DB_HINTS[error.code]) console.error(DB_HINTS[error.code]);
    process.exit(1);
  }
  const pending = await pendingMigrations();
  if (pending.length) {
    console.error(`База отстала от программы: не применено изменений схемы ${pending.length}.`);
    console.error('Выполните npm run db:migrate и запустите сервер снова.');
    process.exit(1);
  }
}

await checkDatabase();
// стартовые средства банка (уставный фонд, валюта, наличные) зачисляются один раз
await ensureFunded().catch((error) => console.error(`Не удалось зачислить стартовые средства банка: ${error.message}`));

/** Сервер приложения - HTTPS, если в .env заданы TLS_CERT и TLS_KEY, иначе HTTP. */
function createServer(app) {
  if (!config.https) return http.createServer(app);
  try {
    return https.createServer({ cert: readFileSync(config.tls.cert), key: readFileSync(config.tls.key) }, app);
  } catch (error) {
    console.error(
      `Не удалось прочитать сертификат HTTPS (${error.message}). Выполните npm run cert или проверьте TLS_CERT и TLS_KEY в .env`
    );
    process.exit(1);
  }
}

const scheme = config.https ? 'https' : 'http';
const server = createServer(createApp());
// чаще всего порт занят сервером, запущенным в другом окне
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Порт ${config.port} занят: сервер уже запущен в другом окне или порт нужен другой программе.`);
  console.error('Закройте то окно (Ctrl+C) или поменяйте PORT в .env');
  process.exit(1);
});
server.listen(config.port, () => {
  console.log(`ТалерБанк: ${scheme}://localhost:${config.port}`);
  // о почте пишем, только если она настроена, но не работает
  if (scheduleOutbox()) {
    verifyMail().catch((e) => console.error(`Почта недоступна: ${e.message}. Проверьте SMTP_* в .env`));
  }
  scheduleBackups();
});

// запросы по HTTP на отдельный порт перенаправляются по HTTPS - на PUBLIC_URL, если он задан, иначе на тот же
// узел. Узел из заголовка Host проверяется, чтобы ответ не уводил на чужой адрес из подделанного заголовка.
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/i;
/** Куда перенаправлять с http на https. */
function redirectTarget(req) {
  if (config.publicUrlGiven) return config.publicUrl;
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
  return `https://${HOST.test(host) ? host : 'localhost'}:${config.port}`;
}
if (config.https && config.tls.redirectPort) {
  http
    .createServer((req, res) => {
      const path = req.url?.startsWith('/') ? req.url : '/';
      res.writeHead(301, { Location: redirectTarget(req) + path }).end();
    })
    .listen(config.tls.redirectPort);
}

// остановка (Ctrl+C, служба Windows, SIGTERM) - новые соединения не принимаются, текущие запросы
// завершаются, затем закрывается пул базы. Если запросы зависли, процесс выходит принудительно
const SHUTDOWN_TIMEOUT_MS = 10_000;
let stopping = false;
/** Плавная остановка - дожидаемся текущих запросов, но не дольше таймаута. */
function shutdown() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  server.close(() =>
    pool
      .end()
      .catch(() => {})
      .finally(() => process.exit(0))
  );
  server.closeIdleConnections?.();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
