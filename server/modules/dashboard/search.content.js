/*
 * Постоянные пункты быстрого поиска в шапке - разделы гостя, быстрые действия клиента, значки разделов сотрудника.
 * Значки - имена линейных значков клиента (client/js/lib/icons.js).
 */

/** Пункт раздела - [значок, название, пояснение, подсказка справа, адрес]. */
const section =
  (group) =>
  ([icon, title, sub, hint, href]) => ({ group, cat: 'Действия', icon, title, sub, hint, href });

/** Гость - публичные разделы и вход. */
export const GUEST_ITEMS = [
  ['coins', 'Вклады', 'Ставки и калькулятор дохода', 'Вклады', '/deposits'],
  ['percent', 'Кредиты', 'Расчёт платежа и графика', 'Кредиты', '/loans'],
  ['swap', 'Курсы валют', 'Конвертер и курсы банка', 'Курсы', '/rates'],
  ['lock', 'Войти в интернет-банк', 'Логин и пароль', 'Вход', '/login']
].map(section('Разделы'));

/** Клиент - быстрые действия. */
export const CLIENT_ACTIONS = [
  [
    'transfer',
    'Перевод клиенту банка',
    'По номеру счёта, с подтверждением кодом',
    'Переводы',
    '/transfers/new?kind=client'
  ],
  ['swap', 'Перевод между своими счетами', 'Мгновенно, с конвертацией', 'Переводы', '/transfers/new?kind=own'],
  ['out', 'Перевод в другой банк', 'Через клиринг', 'Переводы', '/transfers/interbank'],
  ['coins', 'Вклады', 'Открыть вклад, рассчитать доход', 'Вклады', '/deposits'],
  ['percent', 'Кредиты', 'Расчёт графика и заявка', 'Кредиты', '/loans'],
  ['plus', 'Открыть счёт', 'BYN, USD, EUR, RUB, CNY', 'Счета', '/accounts/new'],
  ['cash', 'Курсы валют', 'Конвертер', 'Курсы', '/rates']
].map(section('Быстрые действия'));

/** Сотрудник - значки разделов меню по адресу. */
export const STAFF_ICONS = {
  '/workplace': 'home',
  '/staff/kyc': 'user',
  '/staff/cash': 'cash',
  '/staff/incoming': 'in',
  '/staff/accounts': 'wallet',
  '/staff/loans': 'percent',
  '/staff/fraud': 'shield',
  '/admin/reports': 'news',
  '/admin/rates': 'swap',
  '/admin/users': 'user',
  '/admin/audit': 'receipt',
  '/admin/backups': 'safe',
  '/admin/clearing': 'transfer',
  '/admin/eod': 'check'
};
