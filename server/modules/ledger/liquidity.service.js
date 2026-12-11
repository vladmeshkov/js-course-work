import { pool, withTransaction } from '../../db/pool.js';
import { BusinessError } from '../../shared/errors.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as accountModel from '../accounts/account.model.js';
import * as ratesService from '../rates/rates.service.js';
import * as settingsModel from '../settings/settings.model.js';
import { FOREIGN as FOREIGN_CURRENCIES } from '../../shared/currencies.js';
import { post } from './ledger.service.js';

// Деньги самого банка.
// - Уставный фонд (5000, пассив) - откуда у банка деньги, при первом запуске зачисляется на корсчёт BYN.
// - Корреспондентский счёт (1100, актив) - деньги банка в Нацбанке и у банков-корреспондентов, по валютам.
//   Валюту банк покупает на бирже за BYN - Дт корсчёт USD Кт конверсия USD, Дт конверсия BYN Кт корсчёт BYN.
// - Касса (1010, актив) - наличные, пополняются с корсчёта.
// - Счёт конверсии (1210) - открытая валютная позиция. Плюс - банк держит купленную валюту, минус - продал больше,
//   чем купил. Насколько далеко можно зайти, задаёт настройка fx.position_limit.
// Остатки хранятся как «Кт минус Дт», поэтому у активных счетов деньги банка = остаток со знаком минус.
// Касса и корсчёт не уходят в минус (нельзя выдать больше, чем есть) - это проверяет ledger.post.

const FOREIGN = Object.keys(FOREIGN_CURRENCIES);

/** Стартовые средства банка, копейки - уставный фонд, покупка валюты, наличные в кассе. */
export const START = {
  capital: 2_000_000_000,
  fx: { USD: 15_000_000, EUR: 10_000_000, RUB: 1_500_000_000, CNY: 50_000_000 },
  cash: { BYN: 50_000_000, USD: 3_000_000, EUR: 2_000_000, RUB: 300_000_000, CNY: 10_000_000 }
};

/**
 * Зачисляет стартовые средства банка, если их ещё нет. Безопасно вызывать повторно - каждый документ
 * имеет ключ идемпотентности. Без курсов валют (первый запуск офлайн) покупка валюты откладывается.
 * @returns {Promise<string[]>} что зачислено сейчас
 */
export async function ensureFunded() {
  const done = [];
  await withTransaction((db) => fundCapital(db, done));
  for (const currency of FOREIGN) {
    let byn;
    try {
      byn = await ratesService.toBynOfficial(currency, START.fx[currency]);
    } catch {
      continue; // курсов ещё нет - валюту купим при следующем запуске
    }
    await withTransaction((db) => buyCurrency(db, currency, byn, done));
  }
  return done;
}

/** Уставный фонд на корсчёт BYN и наличные BYN в кассу. */
async function fundCapital(db, done) {
  const corrByn = await ensureInternalAccount(db, 'correspondent', 'BYN');
  const capital = await ensureInternalAccount(db, 'capital', 'BYN');
  const cash = await ensureInternalAccount(db, 'cash', 'BYN');
  const fund = await post(
    {
      type: 'capital',
      description: 'Формирование уставного фонда',
      idempotencyKey: 'bank:capital:BYN',
      skipFundsCheck: true, // уставный фонд - источник денег банка, его остаток не с чем сравнивать
      entries: [{ debit: corrByn.id, credit: capital.id, amount: START.capital, currency: 'BYN' }]
    },
    db
  );
  if (!fund.duplicate) done.push('уставный фонд');
  const reinforce = await post(
    {
      type: 'cash_reinforce',
      description: 'Подкрепление кассы, BYN',
      idempotencyKey: 'bank:cash:BYN',
      entries: [{ debit: cash.id, credit: corrByn.id, amount: START.cash.BYN, currency: 'BYN' }]
    },
    db
  );
  if (!reinforce.duplicate) done.push('касса BYN');
}

/** Покупка стартового запаса валюты за BYN и подкрепление валютной кассы. */
async function buyCurrency(db, currency, byn, done) {
  const corrByn = await ensureInternalAccount(db, 'correspondent', 'BYN');
  const convByn = await ensureInternalAccount(db, 'conversion', 'BYN');
  const corr = await ensureInternalAccount(db, 'correspondent', currency);
  const conv = await ensureInternalAccount(db, 'conversion', currency);
  const cash = await ensureInternalAccount(db, 'cash', currency);
  const purchase = await post(
    {
      type: 'fx_purchase',
      description: `Покупка ${currency} на валютной бирже`,
      idempotencyKey: `bank:fx:${currency}`,
      entries: [
        { debit: corr.id, credit: conv.id, amount: START.fx[currency], currency },
        { debit: convByn.id, credit: corrByn.id, amount: byn, currency: 'BYN' }
      ]
    },
    db
  );
  if (!purchase.duplicate) done.push(`покупка ${currency}`);
  await post(
    {
      type: 'cash_reinforce',
      description: `Подкрепление кассы, ${currency}`,
      idempotencyKey: `bank:cash:${currency}`,
      entries: [{ debit: cash.id, credit: corr.id, amount: START.cash[currency], currency }]
    },
    db
  );
}

/**
 * Проверка лимита открытой валютной позиции перед конвертацией.
 * @param {{query: Function}} db транзакция операции
 * @param {Array<{currency:string, change:number}>} changes изменение остатка счёта конверсии по валютам
 */
export async function checkFxPosition(db, changes) {
  const limit = await settingsModel.getNumber('fx.position_limit', db);
  const toByn = await ratesService.officialConverter(db);
  for (const { currency, change } of changes) {
    if (currency === 'BYN' || !change) continue;
    const conv = await accountModel.findByPurpose(db, 'conversion', currency);
    const before = conv?.balance ?? 0;
    const after = before + change;
    // Обмен, который уменьшает позицию, разрешаем всегда - он только снижает риск банка.
    const grows = Math.abs(after) > Math.abs(before);
    if (grows && toByn(currency, Math.abs(after)) > limit) {
      const verb = change < 0 ? 'продаёт' : 'покупает';
      throw new BusinessError(
        `Банк временно не ${verb} ${currency}: исчерпан лимит открытой валютной позиции`,
        'fx_position_limit'
      );
    }
  }
}

/**
 * Деньги банка по валютам для экрана администратора - корсчёт, касса, валютная позиция и её лимит.
 * Суммы в копейках, положительное число = деньги есть.
 */
export async function overview(db = pool) {
  const limit = await settingsModel.getNumber('fx.position_limit', db);
  const toByn = await ratesService.officialConverter(db);
  const rows = [];
  for (const currency of ['BYN', ...FOREIGN]) {
    const corr = await accountModel.findByPurpose(db, 'correspondent', currency);
    const cash = await accountModel.findByPurpose(db, 'cash', currency);
    const row = { currency, correspondent: -(corr?.balance ?? 0), cash: -(cash?.balance ?? 0) };
    // У BYN валютной позиции нет - это наша собственная валюта.
    if (currency === 'BYN') {
      rows.push({ ...row, position: null, positionByn: null, positionLimit: null, positionUsed: null });
      continue;
    }
    const conv = await accountModel.findByPurpose(db, 'conversion', currency);
    const position = conv?.balance ?? 0;
    const positionByn = bynOrNull(toByn, currency, position);
    const positionUsed = positionByn === null ? null : Math.round((Math.abs(positionByn) / limit) * 100);
    rows.push({ ...row, position, positionByn, positionLimit: limit, positionUsed });
  }
  return rows;
}

/** Пересчёт в BYN или null, если курса этой валюты ещё нет. */
function bynOrNull(toByn, currency, amount) {
  try {
    return toByn(currency, amount);
  } catch {
    return null;
  }
}
