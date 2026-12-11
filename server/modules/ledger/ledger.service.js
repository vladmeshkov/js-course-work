import { pool, withTransaction, isDuplicate } from '../../db/pool.js';
import { BusinessError } from '../../shared/errors.js';
import * as accountModel from '../accounts/account.model.js';
import * as documentModel from './document.model.js';
import { currentBankDate } from '../../shared/bank-date.js';

// Двойная запись - сердце учёта. Через post() проходит любое движение денег в банке.
//
// Проводка - это «с какого счёта (Дт), на какой (Кт), сколько». Остаток счёта = обороты по Кт минус обороты
// по Дт, в копейках. Поэтому у клиента зачисление (Кт) увеличивает остаток. А у активных счетов банка
// (касса, корсчёт, ссуды) остаток отрицательный - это их дебетовое сальдо, то есть деньги банка.
// Касса и корсчёт выше нуля подняться не могут - банк не отдаст денег больше, чем у него есть
// (подробнее в liquidity.service.js).

/** Что сказать, если денег не хватило у самого банка (по назначению внутреннего счёта). */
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
 * Проводит документ - несколько проводок, которые проходят только все вместе.
 * Если передан db, работаем в транзакции вызывающего кода, иначе открываем свою.
 * @param {PostRequest} request
 * @param {import('../../db/pool.js').Db} [db]
 * @returns {Promise<{documentId:number, duplicate:boolean}>}
 */
export function post(request, db) {
  if (db) return postInTransaction(db, request);
  return withTransaction((client) => postInTransaction(client, request));
}

/** Проводка документа внутри уже открытой транзакции. */
async function postInTransaction(db, request) {
  const { type, description = '', initiatedBy = null, idempotencyKey = null, entries, reversesId = null } = request;
  checkEntries(entries);

  // Повтор с тем же ключом (двойной клик, повтор запроса) - документ уже есть, второй раз не проводим.
  if (idempotencyKey) {
    const existing = await documentModel.findIdByKey(db, idempotencyKey);
    if (existing) return { documentId: existing, duplicate: true };
  }

  // Счета блокируются по возрастанию id - два встречных перевода берут блокировки в одном порядке
  // и не ждут друг друга вечно (deadlock). Проверка остатков идёт уже под блокировкой.
  const accounts = await accountModel.lockAll(
    db,
    entries.flatMap((e) => [e.debit, e.credit])
  );
  const changes = balanceChanges(entries, accounts);
  if (!request.skipFundsCheck) await checkFunds(db, changes, accounts);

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
    // Тот же ключ одновременно пришёл в параллельном запросе, и тот успел первым. Отдаём его документ.
    if (isDuplicate(error) && idempotencyKey)
      return { documentId: await documentModel.findIdByKey(db, idempotencyKey), duplicate: true };
    throw error;
  }

  for (const e of entries) await documentModel.insertPosting(db, documentId, e, bankDate);
  for (const [id, change] of changes) await accountModel.addToBalance(db, id, change);
  return { documentId, duplicate: false };
}

/** Проводки сами по себе в порядке - суммы положительные, Дт и Кт разные. */
function checkEntries(entries) {
  if (!entries?.length) throw new Error('Документ без проводок');
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) throw new BusinessError('Сумма должна быть положительной');
    if (e.debit === e.credit) throw new Error('Дебет и кредит совпадают');
  }
}

/**
 * На сколько изменится остаток каждого счёта (Кт увеличивает, Дт уменьшает).
 * Заодно проверяет, что счета существуют, открыты и валюта проводки совпадает с валютой счетов.
 * @returns {Map<number, number>} id счёта -> изменение остатка
 */
function balanceChanges(entries, accounts) {
  const changes = new Map();
  // копим изменение остатка по каждому счёту
  const add = (id, amount) => changes.set(id, (changes.get(id) ?? 0) + amount);
  for (const e of entries) {
    const debit = accounts.get(e.debit);
    const credit = accounts.get(e.credit);
    if (!debit || !credit) throw new BusinessError('Счёт не найден');
    // Это ошибка в коде, а не у клиента - проводка в чужой валюте разбалансировала бы учёт.
    if (debit.currency !== e.currency || credit.currency !== e.currency)
      throw new Error(`Валюта проводки ${e.currency} не совпадает с валютой счёта`);
    if (debit.status === 'closed' || credit.status === 'closed') throw new BusinessError('Счёт закрыт');
    if (debit.status === 'frozen') throw new BusinessError('Счёт заблокирован: списание запрещено');
    add(e.debit, -e.amount);
    add(e.credit, e.amount);
  }
  return changes;
}

/**
 * Хватает ли денег. У клиента остаток после списания минус резервы не должен опуститься ниже неснижаемого.
 * У кассы и корсчёта банка остаток не должен подняться выше нуля. Ссудные счета не проверяем:
 * их остаток и так отрицательный (долг клиента).
 */
async function checkFunds(db, changes, accounts) {
  for (const [id, change] of changes) {
    const account = accounts.get(id);
    if (account.kind === 'internal') {
      const bankMoney = BANK_MONEY[account.purpose];
      if (bankMoney && change > 0 && account.balance + change > 0)
        throw new BusinessError(bankMoney(account.currency), 'bank_liquidity');
      continue;
    }
    if (account.kind === 'loan' || change >= 0) continue;
    const held = await accountModel.heldAmount(db, id);
    if (account.balance + change - held < account.min_balance)
      throw new BusinessError('Недостаточно средств на счёте', 'insufficient_funds');
  }
}

/**
 * Сторно - отменяем документ, повторив его проводки наоборот (Дт и Кт меняются местами).
 * Сами проводки не удаляются и не меняются - их защищают триггеры в базе.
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
      // Сторно возвращает деньги туда, откуда они пришли, поэтому остатки не проверяем.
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
 * Остаток, посчитанный честно по всем проводкам. Им сверяем быстрый остаток в accounts.balance.
 * @param {{query: Function}} db
 */
export const balanceFromPostings = (db, accountId) => documentModel.balanceFromPostings(db, accountId);

/**
 * Проверка двойной записи - в каждой валюте сумма остатков всех счетов должна быть нулём,
 * ведь каждая проводка уменьшает один счёт ровно на столько, на сколько увеличивает другой.
 * @returns {Promise<Array<{currency:string, net:number, ok:boolean}>>}
 */
export async function trialBalance(db = pool) {
  return (await documentModel.netByCurrency(db)).map((r) => ({ ...r, ok: r.net === 0 }));
}
