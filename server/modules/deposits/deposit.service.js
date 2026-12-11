import { withTransaction, pool } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { addMonths, daysBetween, formatDate } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as depositModel from './deposit.model.js';
import { debitAccountError, ensureInternalAccount, openProductAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { clientOf, requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';

// Вклады - открытие, досрочное закрытие и расчёты для калькулятора.
//
// Деньги вклада лежат на отдельном счёте вклада (вид «deposit»). Проценты начисляются каждый месяц
// в день открытия и в последний день срока (это делает deposit-servicing.service.js при закрытии дня):
//   - с капитализацией проценты прибавляются к вкладу;
//   - без капитализации уходят клиенту на текущий счёт.
// В конце срока вклад возвращается на текущий счёт, договор закрывается.
//
// Досрочно закрыть можно только отзывный вклад. Тогда весь срок пересчитывается по ставке
// «до востребования», а лишние проценты, которые клиент уже получил, удерживаются из суммы возврата.

const verifiedClient = (userId) => requireVerified(userId, 'Вклады доступны после проверки анкеты сотрудником банка');

/**
 * Открывает вклад - создаёт счёт вклада и переводит на него сумму с текущего счёта.
 * @param {number} userId
 * @param {{productId:number, sourceAccountId:number, amount:number}} input
 */
export async function openDeposit(userId, { productId, sourceAccountId, amount }) {
  const client = await verifiedClient(userId);
  const product = await depositModel.findProduct(productId);
  if (!product) throw new ValidationError({ productId: 'Выберите вклад' });
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount < product.min_amount)
    errors.amount = `Минимальная сумма вклада: ${product.min_amount / 100} ${product.currency}`;

  const source = await accountModel.findById(sourceAccountId);
  const sourceError = debitAccountError(source, client.id);
  if (sourceError) errors.sourceAccountId = sourceError;
  else if (source.currency !== product.currency)
    errors.sourceAccountId = `Для этого вклада нужен счёт в ${product.currency}`;

  if (Object.keys(errors).length) throw new ValidationError(errors);

  return withTransaction(async (db) => {
    const today = await bankDate(db);
    const account = await openProductAccount(db, {
      clientId: client.id,
      kind: 'deposit',
      title: `Вклад «${product.name}»`,
      currency: product.currency
    });
    const deposit = await depositModel.insert(db, {
      clientId: client.id,
      productId: product.id,
      accountId: account.id,
      payoutAccountId: source.id,
      currency: product.currency,
      amount,
      rate: product.rate_percent,
      demandRate: product.demand_rate_percent,
      capitalization: product.capitalization,
      revocable: product.revocable,
      openedDate: today,
      maturityDate: addMonths(today, product.term_months)
    });
    await ledgerService.post(
      {
        type: 'deposit_open',
        description: `Открытие вклада «${product.name}»`,
        initiatedBy: userId,
        entries: [{ debit: source.id, credit: account.id, amount, currency: product.currency }]
      },
      db
    );
    await notify(
      userId,
      {
        type: 'deposit',
        title: 'Вклад открыт',
        body: `«${product.name}», ${money(amount, product.currency)} до ${formatDate(deposit.maturity_date)}`,
        link: `/deposits/${deposit.id}`
      },
      db
    );
    await auditService.log(
      {
        userId,
        action: 'deposit.open',
        entity: 'deposit',
        entityId: deposit.id,
        details: { amount, product: product.name }
      },
      db
    );
    return deposit;
  });
}

/**
 * Что получит клиент, если закроет вклад сегодня.
 * Проценты за весь срок считаем заново по ставке «до востребования» и сравниваем с уже выплаченными.
 * @returns {{demandInterest:number, paidInterest:number, adjustment:number, payout:number}}
 *   adjustment больше нуля - банк доплачивает проценты, меньше нуля - удерживает лишние
 */
export function quoteEarlyClose(deposit, accountBalance, today) {
  const demandInterest = interestForPeriod(
    deposit.amount,
    Number(deposit.demand_rate_percent),
    deposit.opened_date,
    today
  );
  const paidInterest = deposit.interest_total;
  const adjustment = demandInterest - paidInterest;
  // Выплаченные проценты клиент уже получил, поэтому лишнее забираем из самого вклада.
  return { demandInterest, paidInterest, adjustment, payout: Math.max(0, accountBalance + adjustment) };
}

/** Цифры для экрана «Закрыть вклад досрочно?». */
export async function earlyCloseQuote(userId, depositId) {
  const client = await verifiedClient(userId);
  const deposit = await depositModel.findForClient(depositId, client.id);
  if (!deposit) throw new NotFoundError('Вклад не найден');
  const today = await bankDate(pool);
  return { deposit, today, ...quoteEarlyClose(deposit, deposit.balance, today) };
}

/** Досрочно закрывает отзывный вклад - пересчёт процентов и возврат денег на текущий счёт. */
export async function closeEarly(userId, depositId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const deposit = await depositModel.lock(db, depositId);
    if (!deposit || deposit.client_id !== client.id) throw new NotFoundError('Вклад не найден');
    if (deposit.status !== 'active') throw new BusinessError('Вклад уже закрыт');
    if (!deposit.revocable) throw new BusinessError('Этот вклад безотзывный: досрочно закрыть его нельзя');

    const today = await bankDate(db);
    const account = await accountModel.findById(deposit.account_id, db);
    const quote = quoteEarlyClose(deposit, account.balance, today);
    await settleInterest(db, deposit, quote.adjustment);

    // Остаток берём заново - после пересчёта процентов он изменился.
    const payout = (await accountModel.findById(deposit.account_id, db)).balance;
    if (payout > 0) {
      await ledgerService.post(
        {
          type: 'deposit_return',
          description: `Возврат вклада № ${deposit.id} (досрочно)`,
          entries: [
            { debit: deposit.account_id, credit: deposit.payout_account_id, amount: payout, currency: deposit.currency }
          ]
        },
        db
      );
    }
    await accountModel.close(db, deposit.account_id);
    await depositModel.close(db, deposit.id, 'early_closed', today, quote.demandInterest);

    await notify(
      userId,
      {
        type: 'deposit',
        title: 'Вклад закрыт досрочно',
        body: `Возвращено ${money(payout, deposit.currency)}`,
        link: '/deposits'
      },
      db
    );
    await auditService.log(
      { userId, action: 'deposit.close_early', entity: 'deposit', entityId: deposit.id, details: { payout } },
      db
    );
    return { ...quote, payout };
  });
}

/**
 * Разница процентов при досрочном закрытии - доплата из расходов банка
 * или удержание лишних процентов обратно в расходы.
 */
async function settleInterest(db, deposit, adjustment) {
  if (adjustment === 0) return;
  const expense = await ensureInternalAccount(db, 'expense', deposit.currency);
  const currency = deposit.currency;
  if (adjustment > 0) {
    await ledgerService.post(
      {
        type: 'deposit_interest',
        description: `Проценты по ставке до востребования, вклад № ${deposit.id}`,
        entries: [{ debit: expense.id, credit: deposit.account_id, amount: adjustment, currency }]
      },
      db
    );
  } else {
    await ledgerService.post(
      {
        type: 'deposit_clawback',
        description: `Удержание излишних процентов, вклад № ${deposit.id}`,
        // Удержание может увести счёт вклада в ноль, это нормально - дальше он всё равно закрывается.
        skipFundsCheck: true,
        entries: [{ debit: deposit.account_id, credit: expense.id, amount: -adjustment, currency }]
      },
      db
    );
  }
}

export async function listForClient(userId) {
  const client = await clientModel.findByUserId(userId);
  return client ? depositModel.listByClient(client.id) : [];
}

/** Вклад клиента. Чужой вклад выглядит как несуществующий. */
export async function getForClient(userId, id) {
  const client = await clientOf(userId);
  const deposit = await depositModel.findForClient(id, client.id);
  if (!deposit) throw new NotFoundError('Вклад не найден');
  return deposit;
}

/** Сколько принесёт вклад к концу срока, если открыть его в openedDate (для калькулятора). Месяц за месяцем. */
export function projectIncome({ amount, ratePercent, termMonths, capitalization, openedDate }) {
  let balance = amount;
  let paidUntil = openedDate;
  let paidOut = 0;
  for (let k = 1; k <= termMonths; k++) {
    const next = addMonths(openedDate, k);
    const interest = interestForPeriod(balance, ratePercent, paidUntil, next);
    if (capitalization) balance += interest;
    else paidOut += interest;
    paidUntil = next;
  }
  return { total: balance - amount + paidOut, maturityAmount: balance + paidOut };
}

export const listProducts = () => depositModel.listProducts();

/** Вклад для формы открытия - выбранный (id) или первый из каталога. */
export async function productForForm(id) {
  const product = id ? await depositModel.findProduct(id) : (await listProducts())[0];
  if (!product) throw new NotFoundError('Вклад не найден');
  return product;
}

/** Вклады той же валюты, что и выбранный - между ними можно переключаться в форме открытия. */
export async function productsInCurrency(currency) {
  return (await listProducts()).filter((p) => p.currency === currency);
}

/**
 * Калькулятор на странице вклада - доход и сумма к концу срока, если открыть сегодня.
 * @returns {Promise<{income:number, total:number, currency:string} | null>} null, если продукта нет
 */
export async function quoteProduct(productId, amount) {
  const product = await depositModel.findProduct(productId);
  if (!product) return null;
  const projection = projectIncome({
    amount,
    ratePercent: Number(product.rate_percent),
    termMonths: product.term_months,
    capitalization: product.capitalization,
    openedDate: await bankDate()
  });
  return { income: projection.total, total: projection.maturityAmount, currency: product.currency };
}

/** Вклад для страницы клиента - сколько срока прошло (0-100 %) и сколько дней осталось. */
export async function getWithProgress(userId, id) {
  const deposit = await getForClient(userId, id);
  const opened = deposit.opened_date;
  const total = daysBetween(opened, deposit.maturity_date);
  const passed = deposit.status === 'active' ? daysBetween(opened, await bankDate()) : total;
  return {
    deposit,
    progress: Math.max(0, Math.min(100, Math.round((passed / total) * 100))),
    daysLeft: Math.max(0, total - passed)
  };
}
