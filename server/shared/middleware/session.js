// Сессии express-session хранятся в таблице sessions MySQL, поэтому вход не сбрасывается при перезапуске сервера.
import session from 'express-session';
import { config } from '../../config/index.js';
import { pool } from '../../db/pool.js';

const MAX_AGE_MS = config.session.absoluteMs;
// как часто удалять из таблицы истёкшие сессии
const PRUNE_SECONDS = 15 * 60;

/** Срок хранения записи берётся из cookie сессии, а если его нет - максимальный срок от текущего момента. */
const expiresOf = (data) => (data.cookie?.expires ? new Date(data.cookie.expires) : new Date(Date.now() + MAX_AGE_MS));

/** Хранилище сессий express-session в таблице sessions базы данных. */
class MysqlStore extends session.Store {
  constructor(pruneSeconds) {
    super();
    if (pruneSeconds) {
      const timer = setInterval(() => this.prune().catch(() => {}), pruneSeconds * 1000);
      timer.unref();
    }
  }

  get(sid, callback) {
    pool
      .query('SELECT sess FROM sessions WHERE sid = ? AND expires_at > UTC_TIMESTAMP(3)', [sid])
      .then(({ rows }) => {
        const sess = rows[0]?.sess;
        // mysql2 отдаёт столбец JSON объектом, а текстовый - строкой
        callback(null, typeof sess === 'string' ? JSON.parse(sess) : (sess ?? null));
      })
      .catch(callback);
  }

  set(sid, data, callback) {
    pool
      .query(
        'INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?) AS new ON DUPLICATE KEY UPDATE sess = new.sess, expires_at = new.expires_at',
        [sid, JSON.stringify(data), expiresOf(data)]
      )
      .then(() => callback?.())
      .catch((e) => callback?.(e));
  }

  destroy(sid, callback) {
    pool
      .query('DELETE FROM sessions WHERE sid = ?', [sid])
      .then(() => callback?.())
      .catch((e) => callback?.(e));
  }

  touch(sid, data, callback) {
    pool
      .query('UPDATE sessions SET expires_at = ? WHERE sid = ?', [expiresOf(data), sid])
      .then(() => callback?.())
      .catch((e) => callback?.(e));
  }

  prune() {
    return pool.query('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(3)');
  }
}

/** Сессии хранятся в MySQL, в cookie лежит только идентификатор. */
export function sessionMiddleware() {
  return session({
    store: new MysqlStore(config.isTest ? 0 : PRUNE_SECONDS),
    name: 'sid',
    secret: config.sessionSecret,
    resave: false,
    // пустые сессии гостей не сохраняются, иначе каждый заход робота добавлял бы строку в таблицу
    saveUninitialized: false,
    // httpOnly - скрипт страницы не прочитает cookie, sameSite lax - чужой сайт не пошлёт её в POST-запросе
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd || config.https, maxAge: MAX_AGE_MS }
  });
}
