// Шапка сайта: утилитная полоса, поиск, логотип, меню по роли. Обработчики навешиваются один раз на контейнер (делегирование),
// поэтому шапку можно перерисовывать при каждом переходе.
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

// поиск по банку
let index = null;
let category = 'Все';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderSearch() {
  const input = document.getElementById('search-q');
  const cats = document.getElementById('search-cats');
  const results = document.getElementById('search-results');
  if (!input) return;
  const q = input.value.trim().toLowerCase();
  const list = (index ?? []).filter(
    (it) =>
      (category === 'Все' || it.cat === category) &&
      (!q || `${it.title} ${it.sub} ${it.group}`.toLowerCase().includes(q))
  );
  cats.textContent = '';
  for (const c of ['Все', ...new Set((index ?? []).map((i) => i.cat))]) {
    const b = el('button', 'chip', c);
    b.type = 'button';
    b.setAttribute('aria-selected', String(c === category));
    b.addEventListener('click', () => {
      category = c;
      document.getElementById('search-panel').classList.remove('is-fresh');
      renderSearch();
    });
    cats.appendChild(b);
  }
  results.textContent = '';
  if (!list.length) {
    results.appendChild(el('div', 'search-empty', 'Ничего не нашли. Попробуйте «перевод», «вклад» или «счёт».'));
    return;
  }
  const groups = {};
  let n = 0;
  list.slice(0, 40).forEach((it) => {
    (groups[it.group] ??= []).push(it);
  });
  for (const [name, items] of Object.entries(groups)) {
    const box = el('div', 'search-group');
    box.appendChild(el('div', 'search-group__title', name));
    for (const it of items) {
      const a = el('a', 'search-item');
      a.href = it.href;
      a.style.setProperty('--i', String(Math.min(n++, 12)));
      const mark = el('span', `search-item__ico${it.currency ? ' search-item__ico--flag' : ''}`);
      mark.append(it.currency ? flagNode(it.currency, 30, { round: true }) : iconNode(it.icon, 20));
      a.appendChild(mark);
      const t = el('span', 'search-item__txt');
      t.appendChild(el('b', '', it.title));
      if (it.sub) t.appendChild(el('small', '', it.sub));
      a.appendChild(t);
      a.appendChild(el('span', 'search-item__hint', it.hint));
      const go = el('span', 'search-item__go');
      go.append(iconNode('chevron', 18));
      a.appendChild(go);
      box.appendChild(a);
    }
    results.appendChild(box);
  }
}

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
      // у счетов сервер отдаёт номер и остаток как есть, подпись и подсказка собираются здесь
      index = (await api.get('/search/index')).map((it) =>
        it.iban ? { ...it, sub: formatIban(it.iban), hint: `${formatAmount(it.balance)} ${it.currency}` } : it
      );
    } catch {
      index = [];
    }
  }
  renderSearch();
}

function closeSearch() {
  const panel = document.getElementById('search-panel');
  if (!panel || panel.hidden || panel.classList.contains('is-closing')) return;
  // панель уплывает вверх и только потом скрывается; без анимации (prefers-reduced-motion) - сразу
  if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    panel.classList.add('is-closing');
    // события animationend всплывают и от пунктов списка, поэтому ждём именно анимацию закрытия панели
    const done = (event) => {
      if (event.target !== panel || event.animationName !== 'search-out') return;
      panel.removeEventListener('animationend', done);
      // если за время анимации поиск открыли снова, панель остаётся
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

/** Один раз подключает обработчики шапки: поиск, выход, переключатель темы (его обработчик в theme.js вешается на кнопки при загрузке). */
export function bindHeader(root, { onLogout }) {
  root.addEventListener('click', (event) => {
    const t = event.target;
    if (t.closest('#search-toggle')) {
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
    const tag = event.target?.tagName ?? '';
    if (event.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag) && panel?.hidden) {
      event.preventDefault();
      openSearch();
    }
  });
}
