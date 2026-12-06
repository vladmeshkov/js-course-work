import fs from 'node:fs';
import { config } from '../config/index.js';
import { PUBLIC_PAGES, metaFor, normalizePath } from '../../client/js/seo.js';

/*
 * Оболочка интерфейса и файлы для поисковых систем.
 * index.html один на все адреса, но заголовок, описание, каноническая ссылка и правило индексации
 * подставляются сервером под конкретную страницу: поисковый робот и превью ссылки в мессенджере
 * видят их без выполнения JavaScript. Кабинет и рабочее место сотрудника закрыты от индексации.
 */

const escapeAttr = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Значение атрибута value у тега, отмеченного атрибутом key (между атрибутами могут быть переносы строк).
 * Группа 1 захватывает всё до начала значения, само значение идёт следом до кавычки.
 */
const attr = (tag, key, value) => new RegExp(`(<${tag}\\s+${key}\\s+${value}=")[^"]*`);

let template = null;

/** Шаблон читается один раз; в режиме разработки при каждом запросе, чтобы правки были видны сразу. */
function loadTemplate(file) {
  if (!template || !config.isProd) template = fs.readFileSync(file, 'utf8');
  return template;
}

/**
 * index.html с метаданными адреса.
 * @param {string} file путь к client/index.html
 * @param {string} path адрес страницы
 * @returns {{html:string, indexable:boolean}}
 */
export function renderShell(file, path) {
  const meta = metaFor(path);
  const url = config.publicUrl + normalizePath(path);
  const title = escapeAttr(meta.fullTitle);
  const description = escapeAttr(meta.description);
  const html = loadTemplate(file)
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(attr('meta', 'name="description"', 'content'), `$1${description}`)
    .replace(attr('meta', 'name="robots"', 'content'), `$1${meta.indexable ? 'index, follow' : 'noindex, nofollow'}`)
    .replace(attr('link', 'rel="canonical"', 'href'), `$1${escapeAttr(url)}`)
    .replace(attr('meta', 'property="og:title"', 'content'), `$1${title}`)
    .replace(attr('meta', 'property="og:description"', 'content'), `$1${description}`)
    .replace(attr('meta', 'property="og:url"', 'content'), `$1${escapeAttr(url)}`)
    .replace(/(<meta\s+property="og:image"\s+content=")\//, `$1${config.publicUrl}/`);
  return { html, indexable: meta.indexable };
}

/** robots.txt: публичные страницы открыты, API и личные разделы закрыты. */
export function robotsTxt() {
  return [
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /cabinet',
    'Disallow: /workplace',
    'Disallow: /staff/',
    'Disallow: /admin/',
    'Allow: /',
    '',
    `Sitemap: ${config.publicUrl}/sitemap.xml`,
    ''
  ].join('\n');
}

/** sitemap.xml со всеми публичными страницами. */
export function sitemapXml() {
  const urls = Object.entries(PUBLIC_PAGES).map(
    ([path, page]) =>
      `  <url><loc>${escapeAttr(config.publicUrl + path)}</loc><priority>${page.priority.toFixed(1)}</priority></url>`
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
