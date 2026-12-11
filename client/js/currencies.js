/*
 * Справочник валют, общий для сервера и клиента (как seo.js) - порядок показа, названия, знаки, код флага.
 */

/** Валюты, в которых банк открывает счета, в порядке показа. */
export const CURRENCIES = Object.freeze(['BYN', 'USD', 'EUR', 'RUB', 'CNY']);

/** Название, знак и код флага (client/js/lib/flags.js) по коду валюты. */
export const CURRENCY_INFO = Object.freeze({
  BYN: { symbol: 'Br', name: 'Белорусский рубль', code: 'byn' },
  USD: { symbol: '$', name: 'Доллар США', code: 'usd' },
  EUR: { symbol: '€', name: 'Евро', code: 'eur' },
  RUB: { symbol: '₽', name: 'Российский рубль', code: 'rub' },
  CNY: { symbol: '¥', name: 'Китайский юань', code: 'cny' }
});

/** @param {unknown} code */
export const isCurrency = (code) => CURRENCIES.includes(/** @type {string} */ (code));
