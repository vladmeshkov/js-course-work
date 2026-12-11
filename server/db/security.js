// MySQL 8 проверяет пароль методом caching_sha2_password. После перезапуска службы MySQL пароль ещё не закэширован,
// и для первого входа клиенту нужен открытый ключ сервера. Драйвер по умолчанию его не запрашивает - в сети ключ
// могли бы подменить. Для базы на этом же компьютере подменять некому, поэтому запрос ключа разрешён только локально.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** База на этом же компьютере. */
export const isLocalDb = (databaseUrl) => LOCAL_HOSTS.has(new URL(databaseUrl).hostname);

/** Настройки mysql2 для входа в базу по адресу DATABASE_URL. */
export function authOptions(databaseUrl) {
  return isLocalDb(databaseUrl) ? { allowPublicKeyRetrieval: true } : {};
}
