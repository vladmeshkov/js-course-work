import fs from 'node:fs';
import { config } from '../config/index.js';
import { PUBLIC_PAGES, metaFor, normalizePath } from '../../client/js/seo.js';

/*
 * Оболочка интерфейса и файлы для поисковых систем.
 * index.html один на все адреса, но заголовок, описание, каноническая ссылка и правило индексации
 * подставляются сервером под конкретную страницу - поисковый робот и превью ссылки в мессенджере
 * видят их без выполнения JavaScript. Кабинет и рабочее место сотрудника закрыты от индексации.
 */

const escapeAttr = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Меняет значение атрибута у тега, отмеченного атрибутом key (между атрибутами могут быть переносы строк).
 * Например, setAttr(html, 'meta', 'name="description"', 'content', 'текст').
 */
function setAttr(html, tag, key, value, text) {
  const pattern = new RegExp(`(<${tag}\\s+${key}\\s+${value}=")[^"]*`);
  return html.replace(pattern, (_, start) => start + escapeAttr(text));
}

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
  const image = `${config.publicUrl}/img/emblem.png`;
  // [тег, отмечающий атрибут, изменяемый атрибут, значение]
  const tags = [
    ['meta', 'name="description"', 'content', meta.description],
    ['meta', 'name="keywords"', 'content', meta.keywords],
    ['meta', 'name="robots"', 'content', meta.indexable ? 'index, follow' : 'noindex, nofollow'],
    ['link', 'rel="canonical"', 'href', url],
    ['meta', 'property="og:title"', 'content', meta.fullTitle],
    ['meta', 'property="og:description"', 'content', meta.description],
    ['meta', 'property="og:url"', 'content', url],
    // превью ссылки в мессенджере берёт картинку только по полному адресу
    ['meta', 'property="og:image"', 'content', image],
    ['meta', 'name="twitter:title"', 'content', meta.fullTitle],
    ['meta', 'name="twitter:description"', 'content', meta.description],
    ['meta', 'name="twitter:image"', 'content', image]
  ];
  let html = loadTemplate(file).replace(/<title>[^<]*<\/title>/, `<title>${escapeAttr(meta.fullTitle)}</title>`);
  for (const [tag, key, value, text] of tags) html = setAttr(html, tag, key, value, text);
  return { html, indexable: meta.indexable };
}

/** robots.txt - публичные страницы открыты, API и личные разделы закрыты. */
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
