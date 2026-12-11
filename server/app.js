import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { sessionMiddleware } from './shared/middleware/session.js';
import { csrf } from './shared/middleware/csrf.js';
import { loadUser, enforceStaff2fa } from './shared/middleware/auth.js';
import { notFound, errorHandler } from './shared/middleware/error-handler.js';
import routes from './routes.js';
import { renderShell, robotsTxt, sitemapXml } from './shared/page.js';
import { config } from './config/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'client');
// браузер запоминает, что сайт работает только по HTTPS, на полгода
const HSTS_MAX_AGE_S = 180 * 24 * 60 * 60;

/**
 * Создаёт приложение Express. Сервер запускается отдельно в server.js.
 * Бизнес-логика доступна как JSON API по адресу /api, интерфейс (HTML, CSS, JavaScript) отдаётся как статические файлы:
 * любой другой GET-запрос получает index.html, дальше страницу выбирает клиентский маршрутизатор.
 */
export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          fontSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          // форма выхода и т. п. отправляются только на свой адрес
          formAction: ["'self'"],
          // по HTTP запросы не переводятся на https (иначе на адресе в локальной сети не загрузятся стили и скрипты)
          upgradeInsecureRequests: config.https ? [] : null
        }
      },
      // по HTTP заголовок не нужен
      strictTransportSecurity: config.https ? { maxAge: HSTS_MAX_AGE_S } : false
    })
  );
  app.use(express.static(publicDir, { index: false }));

  const api = express.Router();
  api.use(express.json({ limit: '100kb' }));
  // в Express 5 тела без JSON нет вовсе (undefined) - контроллеры всегда получают объект
  api.use((req, res, next) => {
    req.body ??= {};
    next();
  });
  api.use(sessionMiddleware());
  api.use(csrf);
  api.use(loadUser);
  api.use(enforceStaff2fa);
  api.use(routes);
  api.use(notFound);
  app.use('/api', api);

  // файлы для поисковых систем
  app.get('/robots.txt', (req, res) => res.type('text/plain').send(robotsTxt()));
  app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(sitemapXml()));

  // страницы приложения - клиентский маршрутизатор разбирает адрес сам, сервер подставляет метаданные страницы
  const shell = path.join(publicDir, 'index.html');
  app.get(/^\/(?!api(\/|$)).*/, (req, res, next) => {
    if (path.extname(req.path)) return next();
    const { html, indexable } = renderShell(shell, req.path);
    if (!indexable) res.set('X-Robots-Tag', 'noindex, nofollow');
    res.type('html').send(html);
  });

  // Нет такого файла (картинки, стиля, скрипта) - короткий ответ по-русски вместо английской страницы Express.
  app.use((req, res) => res.status(404).type('text/plain; charset=utf-8').send('Файл не найден'));

  app.use(errorHandler);
  return app;
}
