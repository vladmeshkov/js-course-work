// Шапка сайта - утилитная полоса, поиск, логотип и меню по роли.
// Обработчики висят один раз на контейнере шапки (делегирование), поэтому саму шапку можно
// перерисовывать при каждом переходе.
import { api } from './api.js';
import { avatarOf } from './avatar.js';
import { iconNode } from './icons.js';
import { flagNode } from './flags.js';
import { formatAmount, formatIban } from './format.js';
import { view } from './view.js';

let headerView = null;

/** Загружает разметку шапки (layout.html) один раз при запуске приложения. */
export async function loadHeader() {
  headerView = await view(import.meta.url, 'layout.html');
}

/** Шапка по состоянию сессии и текущему пути (узел для вставки в #site-header). */
export function headerNode(session, path) {
  const { user, nav, unread } = session;
  return headerView.render({
    user,
    role: user ? user.roleName : '',
    unread,
    unreadText: unread > 99 ? '99+' : unread,
    bellLabel: `Уведомления${unread ? ', непрочитанных: ' + unread : ''}`,
    dense: nav.length > 5,
    nav: nav.map((item) => ({
      ...item,
      current: path === item.href || (item.href !== '/' && path.startsWith(`${item.href}/`)) ? 'page' : null
    })),
    profileCurrent: path === '/profile' ? 'page' : null,
    avatar: user
      ? avatarOf({ login: user.login, lastName: user.lastName, firstName: user.firstName, size: 'sm' })
      : null,
    userName: user ? user.firstName || user.login : '',
    guestStrip: !user && !['/login', '/register'].includes(path)
  });
}

// Поиск по банку - индекс (разделы, операции, свои счета) загружается при первом открытии панели.
let index = null;
let category = 'Все';
// Сколько пунктов показываем - длиннее список уже никто не читает, лучше уточнить запрос.
const MAX_RESULTS = 40;

/** Пункты индекса, подходящие под выбранную категорию и введённый текст. */
function found(q) {
  return (index ?? []).filter(
    (it) =>
      (category === 'Все' || it.cat === category) &&
      (!q || `${it.title} ${it.sub} ${it.group}`.toLowerCase().includes(q))
  );
}

/** Найденное по группам. i - номер пункта для лесенки появления, после 12-го задержка уже не растёт. */
function groupsOf(list) {
  const groups = new Map();
  list.slice(0, MAX_RESULTS).forEach((it, n) => {
    if (!groups.has(it.group)) groups.set(it.group, []);
    groups.get(it.group).push({
      ...it,
      i: Math.min(n, 12),
      mark: it.currency ? flagNode(it.currency, 30, { round: true }) : iconNode(it.icon, 20)
    });
  });
  return [...groups].map(([name, items]) => ({ name, items }));
}

/** Рисует результаты поиска с фильтром по разделам. */
function renderSearch() {
  const input = document.getElementById('search-q');
  if (!input) return;
  const cats = ['Все', ...new Set((index ?? []).map((i) => i.cat))];
  document
    .getElementById('search-cats')
    .replaceChildren(
      headerView.part('search-cats', { cats: cats.map((name) => ({ name, selected: String(name === category) })) })
    );
  const results = document.getElementById('search-results');
  results.replaceChildren(
    headerView.part('search-results', { groups: groupsOf(found(input.value.trim().toLowerCase())) })
  );
  // Задержку появления пункта передаём через CSS-переменную - атрибут style в разметке запрещён (CSP).
  results.querySelectorAll('[data-i]').forEach((a) => a.style.setProperty('--i', a.dataset.i));
}

/** Открывает панель поиска. Индекс страниц грузится при первом открытии. */
async function openSearch() {
  const panel = document.getElementById('search-panel');
  if (!panel) return;
  panel.classList.remove('is-closing');
  panel.classList.add('is-fresh');
  panel.hidden = false;
  document.getElementById('search-toggle').setAttribute('aria-expanded', 'true');
  document.getElementById('search-q').focus();
  if (!index) {
    try {
      // У счетов сервер отдаёт номер и остаток как есть, подпись и подсказку собираем здесь.
      index = (await api.get('/search/index')).map((it) =>
        it.iban ? { ...it, sub: formatIban(it.iban), hint: `${formatAmount(it.balance)} ${it.currency}` } : it
      );
    } catch {
      index = [];
    }
  }
  renderSearch();
}

/** Закрывает панель поиска. */
function closeSearch() {
  const panel = document.getElementById('search-panel');
  if (!panel || panel.hidden || panel.classList.contains('is-closing')) return;
  // Панель уплывает вверх и только потом скрывается. Если анимации выключены в системе - сразу.
  if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    panel.classList.add('is-closing');
    // animationend всплывает и от пунктов списка, поэтому ждём именно анимацию закрытия самой панели.
    const done = (event) => {
      if (event.target !== panel || event.animationName !== 'search-out') return;
      panel.removeEventListener('animationend', done);
      // Если за время анимации поиск открыли снова, панель остаётся.
      if (!panel.classList.contains('is-closing')) return;
      panel.classList.remove('is-closing');
      panel.hidden = true;
    };
    panel.addEventListener('animationend', done);
  } else panel.hidden = true;
  const toggle = document.getElementById('search-toggle');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.focus();
}

/** Сбрасывает кэш индекса поиска (после входа и выхода меняются доступные пункты). */
export function resetSearch() {
  index = null;
  category = 'Все';
}

/** Один раз подключает обработчики шапки - поиск, выход и переключатель темы (саму тему меняет theme.js). */
export function bindHeader(root, { onLogout }) {
  root.addEventListener('click', (event) => {
    const t = event.target;
    const cat = t.closest('[data-search-cat]');
    if (cat) {
      category = cat.dataset.searchCat;
      document.getElementById('search-panel').classList.remove('is-fresh');
      renderSearch();
    } else if (t.closest('#search-toggle')) {
      const panel = document.getElementById('search-panel');
      if (panel.hidden || panel.classList.contains('is-closing')) openSearch();
      else closeSearch();
    } else if (t.closest('#search-close')) closeSearch();
    else if (t.closest('[data-logout]')) onLogout();
    else if (t.closest('[data-theme-toggle]')) window.talerTheme.toggle();
    else if (t.closest('.search-item')) closeSearch();
  });
  root.addEventListener('input', (event) => {
    if (event.target.id === 'search-q') {
      document.getElementById('search-panel').classList.remove('is-fresh');
      renderSearch();
    }
  });
  document.addEventListener('keydown', (event) => {
    const panel = document.getElementById('search-panel');
    if (event.key === 'Escape' && panel && !panel.hidden) closeSearch();
    // Клавиша / открывает поиск, как на многих сайтах, но не когда человек печатает в поле.
    const tag = event.target?.tagName ?? '';
    if (event.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag) && panel?.hidden) {
      event.preventDefault();
      openSearch();
    }
  });
}
