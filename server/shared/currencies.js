import { CURRENCIES, CURRENCY_INFO, isCurrency } from '../../client/js/currencies.js';

export { CURRENCIES, CURRENCY_INFO, isCurrency };

/** Иностранные валюты (без BYN) - название и знак для курсов и конвертера. */
export const FOREIGN = Object.freeze(Object.fromEntries(CURRENCIES.slice(1).map((c) => [c, CURRENCY_INFO[c]])));
