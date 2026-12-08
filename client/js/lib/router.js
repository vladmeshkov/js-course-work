// Маршрутизатор: переходы по сайту без перезагрузки страницы (History API).
//
// Каждая страница - отдельный модуль, он загружается только когда нужен (динамический import).
// Модуль экспортирует функцию async (ctx) => ({ title, body, mount?(root) }):
//   body  - готовый DOM-узел страницы (обычно собран из её .html через lib/view.js);
//   mount - вызывается, когда страница уже на экране: тут вешают обработчики.
import { api, setCsrfToken, ApiError, takeChanged } from './api.js';
import { view } from './view.js';
import { headerNode, loadHeader, bindHeader, resetSearch } from './layout.js';
import * as motion from './motion.js';
import { takeFlash, showAlert, flash } from './ui.js';
import { metaFor } from '../seo.js';

const routes = [];
let session = null;
let current = null;
let renderId = 0;

/** Подключает список маршрутов модуля: [{ path: '/accounts/:id', load: () => import(...), access: 'client' }]. */
export function register(list) {
  for (const r of list) {
    const names = [];
    const pattern = r.path.replace(/:(\w+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    });
    routes.push({ ...r, regex: new RegExp(`^${pattern}/?$`), names });
  }
}

// Объёмный значок раздела рядом с заголовком страницы, чтобы все страницы начинались одинаково.
// Если подходят несколько префиксов, побеждает самый длинный.
const HEAD_ICONS = [
  ['/workplace', 'laptop'],
  ['/accounts', 'wallet'],
  ['/statement', 'journal'],
  ['/cards', 'card'],
  ['/deposits/', 'deposit'],
  ['/loans/', 'percent'],
  ['/payments', 'wallet'],
  ['/notifications', 'bell'],
  ['/rates', 'coins'],
  ['/security', 'shield'],
  ['/staff/kyc', 'check'],
  ['/staff/incoming', 'two-banks'],
  ['/staff/accounts', 'lock'],
  ['/staff/loans', 'percent'],
  ['/staff/fraud', 'magnifier'],
  ['/admin/users', 'key'],
  ['/admin/rates', 'coins']
];

/** Ставит значок к заголовку страницы. Заголовки со своим оформлением (класс или картинка) не трогаем. */
function decorateHeading(main, path) {
  const h1 = main.querySelector('h1');
  if (!h1 || h1.className || h1.querySelector('img')) return;
  const parent = h1.parentElement;
  if (parent !== main && !(parent.parentElement === main && parent.matches('.between, .q-head'))) return;
  const key = path.endsWith('/statement') ? '/statement' : path;
  const hit = HEAD_ICONS.filter(([prefix]) => key.startsWith(prefix)).sort((x, y) => y[0].length - x[0].length)[0];
  if (!hit) return;
  const img = document.createElement('img');
  img.src = `/img/3d/${hit[1]}.webp`;
  img.alt = '';
  img.width = 64;
  img.height = 64;
  h1.classList.add('h-ico');
  h1.prepend(img);
}

/** Загружает с сервера состояние сессии: кто вошёл, его меню, токен CSRF. */
export async function refreshSession() {
  session = await api.get('/session');
  setCsrfToken(session.csrfToken);
  resetSearch();
  return session;
}

function match(pathname) {
  for (const r of routes) {
    const m = r.regex.exec(pathname);
    if (m) return { route: r, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

/** Доступ к маршруту по роли: public, auth, client, staff или { permission }. */
function allowed(access = 'public') {
  const u = session.user;
  if (access === 'public') return true;
  if (!u) return false;
  if (access === 'auth') return true;
  if (access === 'client') return u.roleCode === 'client';
  if (access === 'staff') return u.roleCode !== 'client';
  if (access.permission) return u.permissions.includes(access.permission);
  return true;
}

const ERROR_PAGES = {
  404: { title: 'Страница не найдена', heading: 'Такой страницы нет', img: 'magnifier' },
  403: { title: 'Ошибка', heading: 'Нет доступа', img: 'key' },
  other: { title: 'Ошибка', heading: 'Что-то пошло не так', img: 'bell' }
};

async function errorPage(status, message) {
  const v = await view(import.meta.url, 'error.html');
  const kind = ERROR_PAGES[status] ?? ERROR_PAGES.other;
  return {
    title: kind.title,
    error: true,
    body: v.render({ img: `/img/3d/${kind.img}.webp`, status, heading: kind.heading, message })
  };
}

function renderHeader(path) {
  document.getElementById('site-header').replaceChildren(headerNode(session, path));
  // у сотрудников подвал без рекламных ссылок на продукты
  document.documentElement.classList.toggle('staff', Boolean(session?.user && session.user.roleCode !== 'client'));
  window.talerTheme?.sync();
}

/** Открывает адрес без перезагрузки страницы. */
export function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  return render();
}

/** После входа возвращает на страницу, которую пользователь открывал до перехода на вход. */
function rememberReturn(path) {
  try {
    sessionStorage.setItem('returnTo', path);
  } catch {
    /* без возврата */
  }
}

export function takeReturn() {
  try {
    const value = sessionStorage.getItem('returnTo');
    sessionStorage.removeItem('returnTo');
    return value;
  } catch {
    return null;
  }
}

/** Заголовок вкладки и метаданные страницы (описание, ключевые слова, ссылка, индексация) после перехода. */
function applyMeta(pathname, page) {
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

// При самом первом показе фокус не трогаем, он остаётся у браузера.
let first = true;

// Специальный «результат» loadPage: вместо страницы нужно перейти по другому адресу.
const redirectTo = (url) => ({ redirect: url });

/**
 * Загружает страницу для адреса. Возвращает страницу или { redirect } - куда перейти вместо неё.
 * Ошибки API превращаются в страницу ошибки, кроме двух особых: сессия истекла (на вход)
 * и сотруднику нужно включить двухфакторную защиту (на её настройку).
 */
async function loadPage(url) {
  const found = match(url.pathname);
  const backHere = url.pathname + url.search;
  try {
    if (!found) return await errorPage(404, 'Проверьте адрес или вернитесь на главную страницу.');
    if (!allowed(found.route.access)) {
      if (session.user) return await errorPage(403, 'Недостаточно прав для этого раздела.');
      rememberReturn(backHere);
      return redirectTo('/login');
    }
    const module = await found.route.load();
    return await module.default({
      params: found.params,
      query: Object.fromEntries(url.searchParams),
      session,
      navigate,
      refreshSession
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthorized') {
      await refreshSession();
      rememberReturn(backHere);
      return redirectTo('/login');
    }
    if (error instanceof ApiError && error.code === 'staff_2fa_required') {
      flash('info', error.message);
      return redirectTo('/security/2fa/setup');
    }
    if (error instanceof ApiError) return errorPage(error.status || 500, error.message);
    console.error(error);
    return errorPage(500, 'Не удалось показать страницу. Обновите её и повторите.');
  }
}

/** Показывает загруженную страницу: шапка, метаданные, содержимое, обработчики, анимации, фокус. */
function showPage(page, url) {
  const main = document.getElementById('content');
  // Шапку рисуем после загрузки страницы: страница могла поменять сессию (вход, выход, уведомления).
  renderHeader(url.pathname);
  applyMeta(url.pathname, page);
  main.replaceChildren(page.body);
  const message = takeFlash();
  if (message) showAlert(main, message.type, message.message);
  current?.cleanup?.();
  current = page;
  page.mount?.(main);
  decorateHeading(main, url.pathname);
  motion.init(main);
  window.scrollTo(0, 0);
  // Фокус на новую страницу: экранный диктор её объявит, а клавиатура начнёт с начала содержимого.
  if (!first) main.focus({ preventScroll: true });
  first = false;
}

/** Рисует страницу для текущего адреса. */
async function render() {
  // Если пользователь успел перейти дальше, пока грузилась эта страница, её результат выбрасываем.
  const id = ++renderId;
  const url = new URL(location.href);
  motion.busy();
  let page;
  try {
    // После действия (перевод, вклад) сервер мог создать уведомления: берём свежую сессию для колокольчика.
    if (takeChanged()) await refreshSession().catch(() => {});
    page = await loadPage(url);
  } finally {
    // Ровно один done() на каждый busy(), что бы ни случилось, иначе полоса загрузки останется навсегда.
    motion.done();
  }
  if (id !== renderId) return;
  if (page.redirect) {
    history.replaceState(null, '', page.redirect);
    return render();
  }
  if (document.startViewTransition && !motion.reducedMotion)
    await document.startViewTransition(() => showPage(page, url)).updateCallbackDone;
  else showPage(page, url);
}

/** Перехватывает клики по внутренним ссылкам. Внешние адреса, файлы и /api/... открываются как обычно. */
function onClick(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  const a = event.target.closest?.('a[href]');
  if (!a || a.target || a.hasAttribute('download') || a.dataset.native !== undefined) return;
  const href = a.getAttribute('href');
  if (/^(#|mailto:|tel:|[a-z]+:)/i.test(href) || href.startsWith('/api/') || /\.pdf($|\?)/.test(href)) return;
  event.preventDefault();
  if (href !== location.pathname + location.search) navigate(href);
}

/** Запуск приложения: сессия, шапка, первый экран. */
export async function start() {
  motion.setup();
  await Promise.all([refreshSession(), loadHeader()]);
  bindHeader(document.getElementById('site-header'), {
    async onLogout() {
      // Даже если запрос не прошёл (сессия уже истекла), на клиенте всё равно выходим.
      try {
        await api.post('/logout');
      } catch {
        /* сервер уже забыл сессию */
      }
      await refreshSession();
      navigate('/');
    }
  });
  // Запрос получил отказ csrf или unauthorized: сессия истекла или из неё вышли в другой вкладке.
  window.addEventListener('session-lost', async (event) => {
    await refreshSession();
    if (event.detail?.code === 'unauthorized') {
      rememberReturn(location.pathname + location.search);
      flash('info', 'Сеанс завершён. Войдите снова, чтобы продолжить');
      navigate('/login', { replace: true });
    }
  });
  document.addEventListener('click', onClick);
  window.addEventListener('popstate', render);
  await render();
}
