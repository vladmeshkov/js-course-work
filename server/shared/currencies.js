/** Валюты, в которых банк открывает счета, в порядке показа. */
export const CURRENCIES = Object.freeze(['BYN', 'USD', 'EUR', 'RUB', 'CNY']);

/** Иностранные валюты: название и знак для курсов и конвертера. */
export const FOREIGN = Object.freeze({
  USD: { symbol: '$', name: 'Доллар США', code: 'usd' },
  EUR: { symbol: '€', name: 'Евро', code: 'eur' },
  RUB: { symbol: '₽', name: 'Российский рубль', code: 'rub' },
  CNY: { symbol: '¥', name: 'Китайский юань', code: 'cny' }
});

/** @param {unknown} code */
export const isCurrency = (code) => CURRENCIES.includes(/** @type {string} */ (code));
