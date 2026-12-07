import { pool, withTransaction, isDuplicate } from '../../db/pool.js';
import { BusinessError } from '../../shared/errors.js';
import * as accountModel from '../accounts/account.model.js';
import * as documentModel from './document.model.js';
import { currentBankDate } from '../../shared/bank-date.js';

/*
 * Двойная запись. Каждая проводка: Дт счёт, Кт счёт, сумма.
 * Остаток счёта (balance) = обороты по Кт минус обороты по Дт, в копейках.
 * У счёта клиента Кт увеличивает остаток. У активных счетов банка (касса, корсчёт, ссуды)
 * остаток отрицательный: так показывается их дебетовое сальдо, то есть деньги банка.
 * Касса и корсчёт не могут стать положительными (подробнее: liquidity.service.js).
 */

/** Сообщения при нехватке денег у самого банка (по назначению внутреннего счёта). */
const BANK_MONEY = {
  cash: (currency) => `В кассе банка недостаточно наличных ${currency}. Обратитесь в другое отделение или позже`,
  correspondent: (currency) =>
    `Недостаточно средств на корреспондентском счёте банка в ${currency}. Операция не выполнена, попробуйте позже`
};

/**
 * @typedef {{debit:number, credit:number, amount:number, currency:string}} Entry
 * @typedef {{type:string, description?:string, initiatedBy?:number, idempotencyKey?:string, entries:Entry[], reversesId?:number, skipFundsCheck?:boolean}} PostRequest
 */

/**
 * Проводит документ с набором проводок в одной транзакции.
 * Если передан db, проводка выполняется в транзакции вызывающего кода.
 * @param {PostRequest} request
 * @param {import('../../db/pool.js').Db} [db]
 * @returns {Promise<{documentId:number, duplicate:boolean}>}
 */
export function post(request, db) {
  if (db) return postInTransaction(db, request);
  return withTransaction((client) => postInTransaction(client, request));
}

async function postInTransaction(db, request) {
  const { type, description = '', initiatedBy = null, idempotencyKey = null, entries, reversesId = null } = request;
  if (!entries?.length) throw new Error('Документ без проводок');
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) throw new BusinessError('Сумма должна быть положительной');
    if (e.debit === e.credit) throw new Error('Дебет и кредит совпадают');
  }

  if (idempotencyKey) {
    const existing = await documentModel.findIdByKey(db, idempotencyKey);
    if (existing) return { documentId: existing, duplicate: true };
  }

  const accounts = await accountModel.lockAll(
    db,
    entries.flatMap((e) => [e.debit, e.credit])
  );

  // изменение остатка по каждому счёту: Кт увеличивает, Дт уменьшает
  const delta = new Map();
  for (const e of entries) {
    const debit = accounts.get(e.debit);
    const credit = accounts.get(e.credit);
    if (!debit || !credit) throw new BusinessError('Счёт не найден');
    // ошибка вызывающего кода: проводка в чужой валюте разбалансировала бы учёт по валютам
    if (debit.currency !== e.currency || credit.currency !== e.currency)
      throw new Error(`Валюта проводки ${e.currency} не совпадает с валютой счёта`);
    if (debit.status === 'closed' || credit.status === 'closed') throw new BusinessError('Счёт закрыт');
    if (debit.status === 'frozen') throw new BusinessError('Счёт заблокирован: списание запрещено');
    delta.set(e.debit, (delta.get(e.debit) ?? 0) - e.amount);
    delta.set(e.credit, (delta.get(e.credit) ?? 0) + e.amount);
  }

  if (!request.skipFundsCheck) {
    for (const [id, change] of delta) {
      const account = accounts.get(id);
      if (account.kind === 'internal') {
        // касса и корсчёт - активы банка: выдача и перечисление идут по Кт и увеличивают остаток «Кт минус Дт»,
        // выше нуля он подняться не может - банк не отдаст больше денег, чем у него есть
        if (BANK_MONEY[account.purpose] && change > 0 && account.balance + change > 0) {
          throw new BusinessError(BANK_MONEY[account.purpose](account.currency), 'bank_liquidity');
        }
        continue;
      }
      if (account.kind === 'loan' || change >= 0) continue;
      const held = await accountModel.heldAmount(db, id);
      if (account.balance + change - held < account.min_balance) {
        throw new BusinessError('Недостаточно средств на счёте', 'insufficient_funds');
      }
    }
  }

  const bankDate = await currentBankDate(db);
  let documentId;
  try {
    documentId = await documentModel.insertDocument(db, {
      type,
      idempotencyKey,
      initiatedBy,
      bankDate,
      description,
      reversesId
    });
  } catch (error) {
    // параллельный повторный запрос с тем же ключом: возвращаем уже созданный документ
    if (isDuplicate(error) && idempotencyKey)
      return { documentId: await documentModel.findIdByKey(db, idempotencyKey), duplicate: true };
    throw error;
  }

  for (const e of entries) await documentModel.insertPosting(db, documentId, e, bankDate);
  for (const [id, change] of delta) await accountModel.addToBalance(db, id, change);
  return { documentId, duplicate: false };
}

/**
 * Сторно: проводки исправляемого документа повторяются с обратным знаком (Дт и Кт меняются местами).
 * @param {number} documentId
 * @param {{userId?:number, reason?:string}} [options]
 */
export function reverse(documentId, options = {}) {
  return withTransaction(async (db) => {
    const doc = await documentModel.lockDocument(db, documentId);
    if (!doc) throw new BusinessError('Документ не найден');
    if (doc.status === 'reversed') throw new BusinessError('Документ уже сторнирован');
    const postings = await documentModel.postingsOf(db, documentId);
    const result = await postInTransaction(db, {
      type: 'storno',
      description: options.reason ?? `Сторно документа ${documentId}`,
      initiatedBy: options.userId,
      reversesId: documentId,
      skipFundsCheck: true,
      entries: postings.map((p) => ({
        debit: p.credit_account_id,
        credit: p.debit_account_id,
        amount: p.amount,
        currency: p.currency
      }))
    });
    await documentModel.markReversed(db, documentId);
    return result;
  });
}

/**
 * Остаток по проводкам. Нужен для сверки с кэшем accounts.balance.
 * @param {{query: Function}} db
 */
export const balanceFromPostings = (db, accountId) => documentModel.balanceFromPostings(db, accountId);

/**
 * Контроль двойной записи: в каждой валюте сумма остатков всех счетов равна нулю
 * (каждая проводка уменьшает один счёт и ровно настолько увеличивает другой).
 * @returns {Promise<Array<{currency:string, net:number, ok:boolean}>>}
 */
export async function trialBalance(db = pool) {
  return (await documentModel.netByCurrency(db)).map((r) => ({ ...r, ok: r.net === 0 }));
}
