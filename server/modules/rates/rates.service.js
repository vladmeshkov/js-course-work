import { pool, withTransaction } from '../../db/pool.js';
import { decimalComma, roundMinor } from '../../shared/money.js';
import { BusinessError, ValidationError } from '../../shared/errors.js';
import { FOREIGN as NAMES } from '../../shared/currencies.js';
import * as ratesModel from './rates.model.js';
import * as auditService from '../audit/audit.service.js';

// Курсы валют - официальные курсы Нацбанка (api.nbrb.by) и курс банка = курс Нацбанка плюс-минус спред.
// Клиент продаёт валюту банку дешевле официального курса, а покупает дороже - на этой разнице банк зарабатывает.

const FOREIGN = Object.keys(NAMES);

// Курсы по умолчанию, если API Нацбанка недоступен (учебные значения).
// rate - BYN за scale единиц валюты. Нацбанк даёт рубли за 100, юани за 10.
const FALLBACK = {
  USD: { rate: 3.275, scale: 1 },
  EUR: { rate: 3.812, scale: 1 },
  RUB: { rate: 3.59, scale: 100 },
  CNY: { rate: 4.6, scale: 10 }
};

/**
 * Загружает официальные курсы с api.nbrb.by. Если API недоступен, записывает запасные значения.
 * @param {typeof fetch} [fetchFn] можно подменить в тестах
 * @returns {Promise<'nbrb' | 'fallback'>}
 */
export async function refreshRates(fetchFn = fetch) {
  const official = await fetchNbrb(fetchFn);
  const used = official ?? FALLBACK;
  for (const currency of FOREIGN) await ratesModel.upsertRate(currency, used[currency]);
  return official ? 'nbrb' : 'fallback';
}

/** Курсы наших валют с сайта Нацбанка или null, если сайт недоступен или прислал не все валюты. */
async function fetchNbrb(fetchFn) {
  try {
    const response = await fetchFn('https://api.nbrb.by/exrates/rates?periodicity=0', {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return null;
    const found = {};
    for (const item of await response.json()) {
      if (FOREIGN.includes(item.Cur_Abbreviation)) {
        found[item.Cur_Abbreviation] = { rate: item.Cur_OfficialRate, scale: item.Cur_Scale };
      }
    }
    return FOREIGN.every((c) => found[c]) ? found : null;
  } catch {
    return null; // нет сети - возьмём запасные значения
  }
}

/**
 * Последние курсы Нацбанка и спреды банка.
 * @returns {Promise<Map<string, {perUnit:number, buyPercent:number, sellPercent:number}>>} BYN за единицу валюты
 */
async function currentRates(db = pool) {
  const rows = await ratesModel.latestWithSpreads(db);
  const map = new Map([['BYN', { perUnit: 1, buyPercent: 0, sellPercent: 0 }]]);
  for (const r of rows) {
    map.set(r.currency, {
      perUnit: Number(r.rate) / r.scale,
      buyPercent: Number(r.buy_percent),
      sellPercent: Number(r.sell_percent)
    });
  }
  return map;
}

/** Курс валюты, а если его нет - ошибка. */
function need(rates, currency) {
  const entry = rates.get(currency);
  if (!entry) throw new BusinessError(`Нет курса для валюты ${currency}`);
  return entry;
}

/**
 * Эквивалент суммы в BYN по официальному курсу (без спреда). Используется для лимитов.
 * @param {number} amount копейки
 */
export async function toBynOfficial(currency, amount, db = pool) {
  const rates = await currentRates(db);
  return roundMinor(amount * need(rates, currency).perUnit);
}

/**
 * Пересчёт многих сумм в BYN по официальному курсу - курсы читаются один раз (сводки по всем счетам).
 * @returns {Promise<(currency: string, amount: number) => number>}
 */
export async function officialConverter(db = pool) {
  const rates = await currentRates(db);
  return (currency, amount) => roundMinor(amount * need(rates, currency).perUnit);
}

// Курс банка - курс Нацбанка со спредом. Банк покупает валюту дешевле, а продаёт дороже.
// Одно правило и для показа курсов, и для конвертации сумм.
const buyRate = (rate, percent) => rate * (1 - percent / 100);
/** банк продаёт валюту дороже курса Нацбанка */
const sellRate = (rate, percent) => rate * (1 + percent / 100);

/**
 * Конвертация по курсам банка - клиент продаёт валюту по курсу покупки, покупает по курсу продажи.
 * Курс банка = курс Нацбанка со спредом. Округление один раз, в конце.
 * @param {{from:string, to:string, amount:number}} p amount в копейках валюты from
 * @returns {Promise<number>} копейки валюты to
 */
export async function convert({ from, to, amount }, db = pool) {
  if (from === to) return amount;
  const rates = await currentRates(db);
  const source = need(rates, from);
  const target = need(rates, to);
  const byn = buyRate(amount * source.perUnit, source.buyPercent);
  return roundMinor(byn / sellRate(target.perUnit, target.sellPercent));
}

/** Спред банка по валютам вместе с последним курсом Нацбанка (rate - BYN за scale единиц, null - курса ещё нет). */
export async function spreads() {
  const rows = await ratesModel.spreadsWithLatestRate();
  return rows.map((r) => {
    const rate = r.rate === null ? null : Number(r.rate);
    const buyPercent = Number(r.buy_percent);
    const sellPercent = Number(r.sell_percent);
    return {
      ...r,
      buy_percent: buyPercent,
      sell_percent: sellPercent,
      rate,
      buy_rate: rate === null ? null : buyRate(rate, buyPercent),
      sell_rate: rate === null ? null : sellRate(rate, sellPercent)
    };
  });
}

/** Курс с четырьмя знаками и десятичной запятой. */
const rateText = (value) => decimalComma(value.toFixed(4));

/** Курсы банка для блока «Конвертер и курсы» - курс Нацбанка, скорректированный на спред, в порядке FOREIGN. */
export async function bankRates() {
  const rows = (await spreads()).filter((r) => r.rate !== null && Object.hasOwn(NAMES, r.currency));
  rows.sort((a, b) => FOREIGN.indexOf(a.currency) - FOREIGN.indexOf(b.currency));
  return rows.map((r) => ({
    currency: r.currency,
    scale: r.scale,
    ...NAMES[r.currency],
    nb: rateText(r.rate),
    buy: rateText(r.buy_rate),
    sell: rateText(r.sell_rate),
    date: r.rate_date
  }));
}

/**
 * Спред банка по валютам (сотрудник, право на курсы и тарифы).
 * @param {Record<string,{buy:string, sell:string}>} values по валютам
 */
export async function updateSpreads(userId, values) {
  const errors = {};
  const parsed = [];
  for (const [currency, v] of Object.entries(values)) {
    const buy = parsePercent(v.buy);
    const sell = parsePercent(v.sell);
    if (buy === null) errors[`${currency}_buy`] = 'От 0 до 20 %';
    if (sell === null) errors[`${currency}_sell`] = 'От 0 до 20 %';
    parsed.push({ currency, buy, sell });
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  await withTransaction(async (db) => {
    for (const p of parsed) {
      const changed = await ratesModel.updateSpread(db, p);
      if (!changed) continue;
      const details = { buy: p.buy, sell: p.sell };
      await auditService.log({ userId, action: 'rates.spread', entity: 'currency', entityId: p.currency, details }, db);
    }
  });
}

/** Спред в процентах, число от 0 до 20, запятая допускается. null - если введено что-то другое. */
function parsePercent(value) {
  const n = Number(String(value).replace(',', '.'));
  return Number.isNaN(n) || n < 0 || n > 20 ? null : n;
}

/** Обновление курсов по команде сотрудника, с записью в журнал аудита. */
export async function refreshFromNbrb(userId) {
  const source = await refreshRates();
  await auditService.log({ userId, action: 'rates.refresh', details: { source } });
  return source;
}
