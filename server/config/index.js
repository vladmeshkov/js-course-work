/**
 * Конфигурация приложения. Значения берутся из переменных окружения (.env).
 */
const env = process.env;

/** Без этих переменных сервер не запустится. */
function required(name) {
  const value = env[name];
  if (!value) throw new Error(`Не задана переменная окружения ${name}`);
  return value;
}

export const config = {
  isProd: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  // стек ошибки в ответе API только при явном DEBUG=1 (в нём видны SQL и пути к файлам)
  debug: env.DEBUG === '1' || env.DEBUG === 'true',
  // за обратным прокси (nginx) укажите TRUST_PROXY=1, иначе адрес клиента можно подделать заголовком X-Forwarded-For
  trustProxy: Number(env.TRUST_PROXY || 0),
  port: Number(env.PORT || 3000),
  // HTTPS - сертификат и ключ сервера (npm run cert); без них сервер работает по HTTP
  tls: {
    cert: env.TLS_CERT || '',
    key: env.TLS_KEY || '',
    // порт, на котором запросы по HTTP перенаправляются на HTTPS (0 - не слушать)
    redirectPort: Number(env.HTTP_REDIRECT_PORT || 0)
  },
  https: Boolean(env.TLS_CERT && env.TLS_KEY),
  // внешний адрес сайта для канонических ссылок, sitemap.xml и превью в соцсетях
  publicUrl: (
    env.PUBLIC_URL || `${env.TLS_CERT && env.TLS_KEY ? 'https' : 'http'}://localhost:${env.PORT || 3000}`
  ).replace(/\/+$/, ''),
  // адрес задан явно (PUBLIC_URL) - на него ведёт перенаправление с HTTP
  publicUrlGiven: Boolean(env.PUBLIC_URL),
  databaseUrl: env.NODE_ENV === 'test' ? required('TEST_DATABASE_URL') : required('DATABASE_URL'),
  sessionSecret: required('SESSION_SECRET'),
  dataKey: Buffer.from(required('DATA_KEY'), 'hex'),
  bankCode: env.BANK_CODE || 'TLRB',
  backup: {
    dir: env.BACKUP_DIR || 'backups',
    mysqlBinDir: env.MYSQL_BIN_DIR || '',
    intervalHours: Number(env.BACKUP_INTERVAL_HOURS || 24),
    keep: Number(env.BACKUP_KEEP || 14)
  },
  mail: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    // Gmail и Яндекс принимают письма только от имени своего ящика, поэтому по умолчанию отправитель = SMTP_USER
    from: env.MAIL_FROM || (env.SMTP_USER ? `ТалерБанк <${env.SMTP_USER}>` : 'ТалерБанк <no-reply@talerbank.local>')
  },
  login: {
    maxAttempts: Number(env.LOGIN_MAX_ATTEMPTS || 5),
    lockMinutes: Number(env.LOGIN_LOCK_MINUTES || 15)
  },
  // сессия - абсолютный срок после входа и допустимый простой
  session: {
    absoluteMs: 8 * 60 * 60 * 1000,
    idleMs: 30 * 60 * 1000
  },
  // телефон банка в уведомлениях о безопасности
  bankPhone: '147'
};

if (config.dataKey.length !== 32) {
  throw new Error('DATA_KEY должен содержать 64 шестнадцатеричных символа (32 байта)');
}
// значения-заглушки из .env.example - с ними шифрование персональных данных и подпись cookie ничего не защищают
if (
  !config.isTest &&
  (config.dataKey.every((b) => b === 0) || /замените/i.test(config.sessionSecret) || config.sessionSecret.length < 16)
) {
  throw new Error(
    'В .env остались примерные значения SESSION_SECRET или DATA_KEY. Выполните npm run setup или задайте случайные ключи'
  );
}
