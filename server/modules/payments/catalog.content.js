/*
 * Оформление каталога платежей - значки категорий и популярные получатели.
 * Один справочник для каталога (объёмные значки 3D) и поиска в шапке (линейные значки).
 */

/** Значки категорий подбираются по началу названия. icon - объёмный значок, line - линейный. */
const CATEGORY_ICONS = [
  { match: /^(жилищ|коммун)/i, icon: 'house', line: 'home' },
  { match: /^связь/i, icon: 'phone', line: 'phone' },
  { match: /^налог/i, icon: 'tax', line: 'receipt' },
  { match: /^образован/i, icon: 'edu', line: 'news' },
  { match: /^транспорт/i, icon: 'bus', line: 'car' },
  { match: /^благотвор/i, icon: 'heart', line: 'heart' }
];
const DEFAULT_ICON = { icon: 'phone', line: 'receipt' };

/** @returns {{icon: string, line: string}} */
export function categoryIcons(name) {
  return CATEGORY_ICONS.find((c) => c.match.test(String(name ?? ''))) ?? DEFAULT_ICON;
}

/** Популярные получатели на первой странице каталога (по названию поставщика). */
export const POPULAR_PROVIDERS = [
  'Энергосбыт',
  'Мобильный оператор «Синий»',
  'Интернет-провайдер «Сеть»',
  'Налоговая инспекция'
];
