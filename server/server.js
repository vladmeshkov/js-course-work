import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { pool } from './db/pool.js';
import { scheduleBackups } from './modules/admin/backup.service.js';
import { scheduleOutbox, verify as verifyMail } from './modules/notifications/mail.service.js';
import { ensureFunded } from './modules/ledger/liquidity.service.js';

/** Подсказки для частых ошибок подключения к MySQL. */
const DB_HINTS = {
  ER_ACCESS_DENIED_ERROR:
    'MySQL не принимает логин или пароль из DATABASE_URL в .env. Создайте пользователя (docs/install.md, раздел 3) или поправьте пароль в .env.',
  ER_BAD_DB_ERROR: 'База из DATABASE_URL не создана. Выполните CREATE DATABASE из docs/install.md, раздел 3.',
  ECONNREFUSED: 'MySQL не запущен или слушает другой порт. Запустите службу MySQL (MySQL84 в «Службах» Windows).',
  ER_NO_SUCH_TABLE: 'Таблицы не созданы. Выполните npm run db:migrate и npm run db:seed.'
};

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
}

await checkDatabase();
// стартовые средства банка (уставный фонд, валюта, наличные) зачисляются один раз
const funded = await ensureFunded().catch((error) => {
  console.error(`Не удалось зачислить стартовые средства банка: ${error.message}`);
  return [];
});
if (funded.length) console.log(`Средства банка: ${funded.join(', ')}`);
/** Сервер приложения: HTTPS, если в .env заданы TLS_CERT и TLS_KEY, иначе HTTP. */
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
createServer(createApp()).listen(config.port, () => {
  console.log(`ТалерБанк запущен: ${scheme}://localhost:${config.port}`);
  if (!config.https) console.log('HTTPS выключен: для шифрования соединения выполните npm run cert');
  if (scheduleOutbox()) {
    const where = `${config.mail.host}:${config.mail.port}`;
    verifyMail()
      .then(() => console.log(`Почта: ${where}, вход выполнен, коды и уведомления уходят на email клиентов`))
      .catch((e) => console.error(`Почта: ${where} недоступен (${e.message}). Проверьте SMTP_* в .env`));
  } else console.log('Почта не настроена (SMTP_HOST): коды подтверждения показываются на странице');
  if (scheduleBackups()) console.log(`Резервное копирование каждые ${config.backup.intervalHours} ч`);
});

// запросы по HTTP на отдельный порт перенаправляются на тот же адрес по HTTPS
if (config.https && config.tls.redirectPort) {
  http
    .createServer((req, res) => {
      const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
      res.writeHead(301, { Location: `https://${host}:${config.port}${req.url}` }).end();
    })
    .listen(config.tls.redirectPort, () =>
      console.log(`Перенаправление http://localhost:${config.tls.redirectPort} -> HTTPS`)
    );
}
