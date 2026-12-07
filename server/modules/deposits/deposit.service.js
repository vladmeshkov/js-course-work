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

/*
 * Вклад. Основная сумма лежит на отдельном счёте вклада (вид «deposit»).
 * Проценты начисляются по ежемесячным датам открытия и в день окончания срока:
 *   - с капитализацией проценты прибавляются к счёту вклада;
 *   - без капитализации проценты выплачиваются на текущий счёт клиента.
 * В день окончания срока вклад возвращается на текущий счёт, договор закрывается.
 * Досрочное расторжение (только отзывные вклады): весь срок пересчитывается по ставке «до востребования»,
 * излишне выплаченные проценты удерживаются из суммы возврата.
 */

const verifiedClient = (userId) => requireVerified(userId, 'Вклады доступны после проверки анкеты сотрудником банка');

/**
 * Открывает вклад: создаёт счёт вклада и переводит на него сумму с текущего счёта.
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
  const sourceError =
    debitAccountError(source, client.id) ??
    (source.currency !== product.currency ? `Для этого вклада нужен счёт в ${product.currency}` : null);
  if (sourceError) errors.sourceAccountId = sourceError;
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
 * Расчёт досрочного расторжения: что получит клиент.
 * @returns {{demandInterest:number, paidInterest:number, adjustment:number, payout:number}}
 *   adjustment: доплата процентов (больше нуля) или удержание излишне выплаченных (меньше нуля)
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
  // выплаченные проценты у клиента уже есть, поэтому перерасход удерживается из суммы вклада
  return { demandInterest, paidInterest, adjustment, payout: Math.max(0, accountBalance + adjustment) };
}

/** Данные для экрана подтверждения досрочного расторжения. */
export async function earlyCloseQuote(userId, depositId) {
  const client = await verifiedClient(userId);
  const deposit = await depositModel.findForClient(depositId, client.id);
  if (!deposit) throw new NotFoundError('Вклад не найден');
  const today = await bankDate(pool);
  return { deposit, today, ...quoteEarlyClose(deposit, deposit.balance, today) };
}

/**
 * Досрочно расторгает отзывный вклад.
 */
export async function closeEarly(userId, depositId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const locked = await depositModel.lock(db, depositId);
    if (!locked || locked.client_id !== client.id) throw new NotFoundError('Вклад не найден');
    if (locked.status !== 'active') throw new BusinessError('Вклад уже закрыт');
    if (!locked.revocable) throw new BusinessError('Этот вклад безотзывный: досрочно закрыть его нельзя');
    const today = await bankDate(db);
    const account = await accountModel.findById(locked.account_id, db);
    const quote = quoteEarlyClose(locked, account.balance, today);

    const expense = await ensureInternalAccount(db, 'expense', locked.currency);
    if (quote.adjustment > 0) {
      await ledgerService.post(
        {
          type: 'deposit_interest',
          description: `Проценты по ставке до востребования, вклад № ${locked.id}`,
          entries: [
            { debit: expense.id, credit: locked.account_id, amount: quote.adjustment, currency: locked.currency }
          ]
        },
        db
      );
    } else if (quote.adjustment < 0) {
      // удержание излишне начисленных процентов обратной проводкой
      await ledgerService.post(
        {
          type: 'deposit_clawback',
          description: `Удержание излишних процентов, вклад № ${locked.id}`,
          skipFundsCheck: true,
          entries: [
            { debit: locked.account_id, credit: expense.id, amount: -quote.adjustment, currency: locked.currency }
          ]
        },
        db
      );
    }
    const final = (await accountModel.findById(locked.account_id, db)).balance;
    if (final > 0) {
      await ledgerService.post(
        {
          type: 'deposit_return',
          description: `Возврат вклада № ${locked.id} (досрочно)`,
          entries: [
            { debit: locked.account_id, credit: locked.payout_account_id, amount: final, currency: locked.currency }
          ]
        },
        db
      );
    }
    await accountModel.close(db, locked.account_id);
    await depositModel.close(db, locked.id, 'early_closed', today, quote.demandInterest);
    await notify(
      userId,
      {
        type: 'deposit',
        title: 'Вклад закрыт досрочно',
        body: `Возвращено ${money(final, locked.currency)}`,
        link: '/deposits'
      },
      db
    );
    await auditService.log(
      { userId, action: 'deposit.close_early', entity: 'deposit', entityId: locked.id, details: { payout: final } },
      db
    );
    return { ...quote, payout: final };
  });
}

export async function listForClient(userId) {
  const client = await clientModel.findByUserId(userId);
  return client ? depositModel.listByClient(client.id) : [];
}

export async function getForClient(userId, id) {
  const client = await clientOf(userId);
  const deposit = await depositModel.findForClient(id, client.id);
  if (!deposit) throw new NotFoundError('Вклад не найден');
  return deposit;
}

/** Прогноз дохода по условиям продукта (для калькулятора). */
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
/** Вклад для формы открытия: выбранный (id) или первый из каталога. */
export async function productForForm(id) {
  const product = id ? await depositModel.findProduct(id) : (await listProducts())[0];
  if (!product) throw new NotFoundError('Вклад не найден');
  return product;
}

/**
 * Расчёт калькулятора по продукту: доход и сумма к концу срока при открытии сегодня.
 * @returns {Promise<{income:number, total:number, currency:string} | null>} null, если продукта нет
 */
export async function quoteProduct(productId, amount) {
  const product = await depositModel.findProduct(productId);
  if (!product) return null;
  const r = projectIncome({
    amount,
    ratePercent: Number(product.rate_percent),
    termMonths: product.term_months,
    capitalization: product.capitalization,
    openedDate: await bankDate()
  });
  return { income: r.total, total: r.maturityAmount, currency: product.currency };
}

/** Вклад клиента с долей прошедшего срока (0-100 %) и числом оставшихся дней. */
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
