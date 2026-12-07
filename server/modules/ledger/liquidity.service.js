import { pool, withTransaction } from '../../db/pool.js';
import { BusinessError } from '../../shared/errors.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as accountModel from '../accounts/account.model.js';
import * as ratesService from '../rates/rates.service.js';
import * as settingsModel from '../settings/settings.model.js';
import { FOREIGN as FOREIGN_CURRENCIES } from '../../shared/currencies.js';
import { post } from './ledger.service.js';

/*
 * Деньги самого банка.
 * - Уставный фонд (5000, пассив) - источник средств: при первом запуске зачисляется на корреспондентский счёт BYN.
 * - Корреспондентский счёт (1100, актив) - деньги банка в Нацбанке и у банков-корреспондентов в каждой валюте.
 *   Валюту банк покупает на бирже за BYN: Дт корсчёт USD Кт конверсия USD, Дт конверсия BYN Кт корсчёт BYN.
 * - Касса (1010, актив) - наличные, подкрепляются с корсчёта.
 * - Счёт конверсии (1210) - открытая валютная позиция: плюс - банк держит купленную валюту, минус - продал больше,
 *   чем купил. Её размер ограничен настройкой fx.position_limit.
 * Остатки хранятся со знаком «Кт минус Дт», у активных счетов деньги банка = минус остаток.
 * Касса и корсчёт не могут уйти в минус по смыслу (выдать больше, чем есть): проверку делает ledger.post.
 */

const FOREIGN = Object.keys(FOREIGN_CURRENCIES);

/** Стартовые средства банка, копейки: уставный фонд, покупка валюты, наличные в кассе. */
export const START = {
  capital: 2_000_000_000,
  fx: { USD: 15_000_000, EUR: 10_000_000, RUB: 1_500_000_000, CNY: 50_000_000 },
  cash: { BYN: 50_000_000, USD: 3_000_000, EUR: 2_000_000, RUB: 300_000_000, CNY: 10_000_000 }
};

/**
 * Зачисляет стартовые средства банка, если их ещё нет. Безопасно вызывать повторно: каждый документ
 * имеет ключ идемпотентности. Без курсов валют (первый запуск офлайн) покупка валюты откладывается.
 * @returns {Promise<string[]>} что зачислено сейчас
 */
export async function ensureFunded() {
  const done = [];
  await withTransaction(async (db) => {
    const corrByn = await ensureInternalAccount(db, 'correspondent', 'BYN');
    const capital = await ensureInternalAccount(db, 'capital', 'BYN');
    const r = await post(
      {
        type: 'capital',
        description: 'Формирование уставного фонда',
        idempotencyKey: 'bank:capital:BYN',
        skipFundsCheck: true,
        entries: [{ debit: corrByn.id, credit: capital.id, amount: START.capital, currency: 'BYN' }]
      },
      db
    );
    if (!r.duplicate) done.push('уставный фонд');
    const cash = await ensureInternalAccount(db, 'cash', 'BYN');
    const c = await post(
      {
        type: 'cash_reinforce',
        description: 'Подкрепление кассы, BYN',
        idempotencyKey: 'bank:cash:BYN',
        entries: [{ debit: cash.id, credit: corrByn.id, amount: START.cash.BYN, currency: 'BYN' }]
      },
      db
    );
    if (!c.duplicate) done.push('касса BYN');
  });
  for (const currency of FOREIGN) {
    let byn;
    try {
      byn = await ratesService.toBynOfficial(currency, START.fx[currency]);
    } catch {
      continue; // курсов ещё нет: валюта будет куплена при следующем запуске
    }
    await withTransaction(async (db) => {
      const corrByn = await ensureInternalAccount(db, 'correspondent', 'BYN');
      const convByn = await ensureInternalAccount(db, 'conversion', 'BYN');
      const corr = await ensureInternalAccount(db, 'correspondent', currency);
      const conv = await ensureInternalAccount(db, 'conversion', currency);
      const cash = await ensureInternalAccount(db, 'cash', currency);
      const fx = await post(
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
      if (!fx.duplicate) done.push(`покупка ${currency}`);
      await post(
        {
          type: 'cash_reinforce',
          description: `Подкрепление кассы, ${currency}`,
          idempotencyKey: `bank:cash:${currency}`,
          entries: [{ debit: cash.id, credit: corr.id, amount: START.cash[currency], currency }]
        },
        db
      );
    });
  }
  return done;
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
    const position = (conv?.balance ?? 0) + change;
    const positionByn = toByn(currency, Math.abs(position));
    // позицию, которая уменьшается по модулю, не запрещаем: обмен в обратную сторону всегда возможен
    if (positionByn > limit && Math.abs(position) > Math.abs(conv?.balance ?? 0)) {
      throw new BusinessError(
        change < 0
          ? `Банк временно не продаёт ${currency}: исчерпан лимит открытой валютной позиции`
          : `Банк временно не покупает ${currency}: исчерпан лимит открытой валютной позиции`,
        'fx_position_limit'
      );
    }
  }
}

/**
 * Деньги банка по валютам для экрана администратора: корсчёт, касса, валютная позиция и её лимит.
 * Суммы в копейках, положительное число = деньги есть.
 */
export async function overview(db = pool) {
  const limit = await settingsModel.getNumber('fx.position_limit', db);
  const toByn = await ratesService.officialConverter(db);
  const rows = [];
  for (const currency of ['BYN', ...FOREIGN]) {
    const corr = await accountModel.findByPurpose(db, 'correspondent', currency);
    const cash = await accountModel.findByPurpose(db, 'cash', currency);
    const conv = await accountModel.findByPurpose(db, 'conversion', currency);
    const position = currency === 'BYN' ? null : (conv?.balance ?? 0);
    let positionByn = null;
    if (position !== null) {
      try {
        positionByn = toByn(currency, position);
      } catch {
        positionByn = null;
      }
    }
    rows.push({
      currency,
      correspondent: -(corr?.balance ?? 0),
      cash: -(cash?.balance ?? 0),
      position,
      positionByn,
      positionLimit: position === null ? null : limit,
      positionUsed: positionByn === null || position === null ? null : Math.round((Math.abs(positionByn) / limit) * 100)
    });
  }
  return rows;
}
