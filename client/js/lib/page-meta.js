// Заголовок вкладки и метатеги страницы для поисковиков и превью ссылок.
// При первой загрузке их подставляет сервер, а при переходах внутри сайта - эта функция.
import { metaFor } from '../seo.js';

/** Заголовок вкладки и метаданные страницы (описание, ключевые слова, ссылка, индексация) после перехода. */
export function applyMeta(pathname, page) {
  const meta = metaFor(pathname, page.title);
  const indexable = meta.indexable && !page.error;
  document.title = meta.fullTitle;
  const set = (selector, attr, value) => document.head.querySelector(selector)?.setAttribute(attr, value);
  const url = location.origin + pathname;
  set('meta[name="description"]', 'content', meta.description);
  set('meta[name="keywords"]', 'content', meta.keywords);
  set('meta[name="robots"]', 'content', indexable ? 'index, follow' : 'noindex, nofollow');
  set('link[rel="canonical"]', 'href', url);
  set('meta[property="og:title"]', 'content', meta.fullTitle);
  set('meta[property="og:description"]', 'content', meta.description);
  set('meta[property="og:url"]', 'content', url);
  set('meta[name="twitter:title"]', 'content', meta.fullTitle);
  set('meta[name="twitter:description"]', 'content', meta.description);
}
