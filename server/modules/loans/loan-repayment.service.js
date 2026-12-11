// Погашение кредита по желанию клиента - внести очередной платёж раньше срока, погасить часть долга
// или закрыть кредит целиком. Плановые списания по графику делает loan-servicing.service.js при закрытии дня.

import { withTransaction } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import { rebuildAfterPrepayment } from './schedule.js';
import * as accountModel from '../accounts/account.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import { canPay, chargeInstallment, penaltyOn } from './loan-servicing.service.js';

const verifiedClient = (userId) => requireVerified(userId, 'Кредиты доступны после проверки анкеты сотрудником банка');

/** платёж ещё не оплачен (в срок или с просрочкой) */
const isUnpaid = (row) => row.status === 'planned' || row.status === 'overdue';

/** Блокирует кредит клиента до конца транзакции. Чужой или уже закрытый кредит - ошибка. */
async function lockActiveLoan(db, client, loanId) {
  const loan = await loanModel.lockLoan(db, loanId);
  if (!loan || loan.client_id !== client.id) throw new NotFoundError('Кредит не найден');
  if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
  return loan;
}

/**
 * Сколько нужно, чтобы закрыть кредит сегодня - остаток долга, проценты с даты последней оплаты
 * и пеня по просрочкам. Если клиент заранее оплатил очередной платёж, часть процентов за ещё
 * не прошедшие дни возвращается.
 */
export function quoteFull(loan, schedule, today) {
  const interest = interestForPeriod(loan.principal_balance, Number(loan.rate_percent), loan.last_paid_date, today);
  const penalty = schedule.filter((r) => r.status === 'overdue').reduce((sum, r) => sum + r.penalty, 0);
  const refund = unusedInterest(loan, schedule, today);
  const total = loan.principal_balance + interest + penalty - refund;
  return { principal: loan.principal_balance, interest, penalty, refund, total };
}

/**
 * Проценты, оплаченные вперёд. Платёж по графику включает проценты по дату платежа. Если его внесли раньше,
 * а потом закрывают кредит до этой даты, проценты за оставшиеся дни клиенту не нужны:
 * считаем их долю пропорционально дням.
 */
function unusedInterest(loan, schedule, today) {
  const paidUntil = loan.last_paid_date;
  if (paidUntil <= today) return 0;
  const i = schedule.findIndex((r) => r.status === 'paid' && r.due_date === paidUntil);
  if (i < 0) return 0;
  const periodStart = i > 0 ? schedule[i - 1].due_date : loan.opened_date;
  const periodDays = daysBetween(periodStart, paidUntil);
  if (periodDays <= 0) return 0;
  return Math.round((schedule[i].interest * daysBetween(today, paidUntil)) / periodDays);
}

/**
 * «Очередной платёж» - ближайший неоплаченный платёж графика списывается сегодня (просроченный - вместе с пеней)
 * и считается оплаченным, а следующий платёж будет уже в следующем месяце графика.
 * Проценты в платеже начислены по его дату, поэтому оплачено «по» дату платежа, а не по сегодня.
 * @param {number} userId
 * @param {number} loanId
 */
export async function payNext(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await lockActiveLoan(db, client, loanId);
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const row = schedule.find(isUnpaid);
    if (!row) throw new BusinessError('Неоплаченных платежей нет');

    const penaltyRate = await settingsModel.getNumber('loan.penalty_percent_day', db);
    const penalty = penaltyOn(row, today, penaltyRate);
    const total = row.principal + row.interest + penalty;
    if (!(await canPay(db, loan.payout_account_id, total)))
      throw new BusinessError(`На счёте не хватает денег: нужно ${money(total)}`, 'insufficient_funds');

    await chargeInstallment(db, loan, row, penalty, userId);
    await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: today, penalty, penalty_from: null });

    const due = row.due_date;
    const balance = loan.principal_balance - row.principal;
    const patch = { principal_balance: balance, last_paid_date: due > today ? due : today };
    const left = schedule.filter((r) => r.id !== row.id && isUnpaid(r));
    const closed = left.length === 0 && balance === 0;
    if (closed) {
      patch.status = 'closed';
      patch.closed_date = today;
      await accountModel.close(db, loan.account_id);
    }
    await loanModel.updateLoan(db, loan.id, patch);

    const next = left[0]?.due_date ?? null;
    const after = next ? ` Следующий платёж ${formatDate(next)}.` : ' Кредит погашен.';
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Платёж по кредиту внесён',
        body: `Договор № ${loan.id}: ${money(total)} за ${formatDate(due)}.${after}`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.pay_next', entity: 'loan', entityId: loan.id, details: { no: row.no, total } },
      db
    );
    return { paid: total, due, next, closed };
  });
}

/** Полное досрочное погашение - списываем всё по quoteFull, отменяем будущие платежи и закрываем ссудный счёт. */
export async function repayFull(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await lockActiveLoan(db, client, loanId);
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const quote = quoteFull(loan, schedule, today);

    const income = await ensureInternalAccount(db, 'income', 'BYN');
    const from = loan.payout_account_id;
    const entries = [{ debit: from, credit: loan.account_id, amount: quote.principal, currency: 'BYN' }];
    const interestAndPenalty = quote.interest + quote.penalty;
    if (interestAndPenalty > 0)
      entries.push({ debit: from, credit: income.id, amount: interestAndPenalty, currency: 'BYN' });
    // Проценты, оплаченные вперёд, банк возвращает из доходов.
    if (quote.refund > 0) entries.push({ debit: income.id, credit: from, amount: quote.refund, currency: 'BYN' });

    await ledgerService.post(
      {
        type: 'loan_payoff',
        description: `Полное погашение кредита, договор № ${loan.id}`,
        initiatedBy: userId,
        entries
      },
      db
    );
    await loanModel.cancelPlanned(db, loan.id);
    await loanModel.updateLoan(db, loan.id, {
      principal_balance: 0,
      status: 'closed',
      closed_date: today,
      last_paid_date: today
    });
    await accountModel.close(db, loan.account_id);
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Кредит погашен',
        body: `Договор № ${loan.id}: списано ${money(quote.total)}`,
        link: '/loans'
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.payoff', entity: 'loan', entityId: loan.id, details: { total: quote.total } },
      db
    );
    return quote;
  });
}

/**
 * Частичное досрочное погашение - гасим часть долга и проценты за прошедшие дни, потом пересчитываем график.
 * Клиент выбирает, что уменьшить - срок (mode 'term', платёж прежний) или платёж (mode 'payment', срок прежний).
 * @param {number} userId
 * @param {number} loanId
 * @param {{amount:number, mode:'term'|'payment'}} p amount - сколько направить в погашение долга, копейки
 */
export async function repayPartial(userId, loanId, { amount, mode }) {
  const client = await verifiedClient(userId);
  if (!['term', 'payment'].includes(mode))
    throw new ValidationError({ mode: 'Выберите, что уменьшить: срок или платёж' });

  return withTransaction(async (db) => {
    const loan = await lockActiveLoan(db, client, loanId);
    const schedule = await loanModel.schedule(loan.id, db);
    if (schedule.some((r) => r.status === 'overdue')) throw new BusinessError('Сначала погасите просроченные платежи');
    if (!Number.isSafeInteger(amount) || amount <= 0)
      throw new ValidationError({ amount: 'Введите сумму больше нуля' });
    if (amount >= loan.principal_balance)
      throw new ValidationError({ amount: 'Сумма не меньше остатка долга. Выберите полное погашение' });

    const today = await bankDate(db);
    // После «Очередного платежа» проценты уже оплачены вперёд, по дату того платежа. Второй раз их не берём.
    const lastPaid = loan.last_paid_date;
    const paidThrough = lastPaid > today ? lastPaid : today;
    const accrued = interestForPeriod(loan.principal_balance, Number(loan.rate_percent), lastPaid, today);

    const income = await ensureInternalAccount(db, 'income', 'BYN');
    const entries = [{ debit: loan.payout_account_id, credit: loan.account_id, amount, currency: 'BYN' }];
    if (accrued > 0)
      entries.push({ debit: loan.payout_account_id, credit: income.id, amount: accrued, currency: 'BYN' });
    await ledgerService.post(
      {
        type: 'loan_partial',
        description: `Частичное досрочное погашение, договор № ${loan.id}`,
        initiatedBy: userId,
        entries
      },
      db
    );

    const newBalance = loan.principal_balance - amount;
    const rows = newSchedule(loan, schedule, { newBalance, mode, paidThrough });
    await loanModel.deletePlanned(db, loan.id);
    await loanModel.insertInstallments(db, loan.id, rows);
    await loanModel.updateLoan(db, loan.id, { principal_balance: newBalance, last_paid_date: paidThrough });

    await notify(
      userId,
      {
        type: 'loan',
        title: 'Досрочный платёж принят',
        body: `Договор № ${loan.id}: остаток долга ${money(newBalance)}, график пересчитан`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.partial', entity: 'loan', entityId: loan.id, details: { amount, mode } },
      db
    );
    return { paid: amount + accrued, accrued, newBalance, installments: rows.length };
  });
}

/** Оставшиеся платежи после частичного погашения - те же даты, но меньший долг. */
function newSchedule(loan, schedule, { newBalance, mode, paidThrough }) {
  const remaining = schedule.filter((r) => r.status === 'planned');
  const [first] = remaining;
  const rate = Number(loan.rate_percent);
  // Текущий платёж - при mode 'term' он сохраняется, а срок сокращается.
  // У аннуитета это весь платёж, у дифференцированного графика - только часть основного долга.
  const currentPayment =
    loan.schedule_type === 'annuity'
      ? first.principal + first.interest
      : Math.floor(loan.principal_balance / remaining.length);
  return rebuildAfterPrepayment({
    balance: newBalance,
    annualPercent: rate,
    type: loan.schedule_type,
    mode,
    dueDates: remaining.map((r) => r.due_date),
    currentPayment,
    firstNo: first.no,
    // Первый платёж нового графика несёт проценты с даты оплаты, а не с прошлой даты графика.
    firstInterest: interestForPeriod(newBalance, rate, paidThrough, first.due_date)
  });
}
