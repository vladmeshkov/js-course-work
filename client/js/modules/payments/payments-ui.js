// Общие помощники страниц платежей.
import { percent } from '../../lib/format.js';

/** «1 услуга», «2 услуги», «5 услуг» - слово после числа. */
export function servicesWord(count) {
  const n = Number(count);
  if (n % 10 === 1 && n % 100 !== 11) return 'услуга';
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return 'услуги';
  return 'услуг';
}

/** Строка про комиссию поставщика, например «, комиссия 1,5%». */
export function feeNote(feePercent) {
  return Number(feePercent) > 0 ? `, комиссия ${percent(feePercent)}%` : '';
}
