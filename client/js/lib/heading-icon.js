// Объёмный значок раздела рядом с заголовком страницы, чтобы все страницы начинались одинаково.
// Ставит его маршрутизатор после показа страницы, в разметку страниц значок не пишется.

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
export function decorateHeading(main, path) {
  const h1 = main.querySelector('h1');
  if (!h1 || h1.className || h1.querySelector('img')) return;
  // Значок нужен только у заголовка самой страницы, а не у заголовков внутри карточек.
  const parent = h1.parentElement;
  if (parent !== main && !(parent.parentElement === main && parent.matches('.between, .q-head'))) return;
  // Выписка лежит по адресу /accounts/5/statement, но значок у неё свой, а не как у счетов.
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
