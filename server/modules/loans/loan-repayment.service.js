import { withTransaction } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import { percentOf } from '../../shared/money.js';
import { rebuildAfterPrepayment } from './schedule.js';
import * as accountModel from '../accounts/account.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify, money } from '../notifications/notification.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import { canPay, chargeInstallment } from './loan-servicing.service.js';

/*
 * Погашение кредита по инициативе клиента: очередной платёж раньше срока, частичное и полное досрочное погашение.
 * Плановые списания по графику выполняет loan-servicing.service.js при закрытии операционного дня.
 */

const verifiedClient = (userId) => requireVerified(userId, 'Кредиты доступны после проверки анкеты сотрудником банка');

/** Сумма полного досрочного погашения: долг, проценты с даты последней оплаты и начисленная пеня. */
export function quoteFull(loan, schedule, today) {
  const interest = interestForPeriod(
    loan.principal_balance,
    Number(loan.rate_percent),
    String(loan.last_paid_date).slice(0, 10),
    today
  );
  const penalty = schedule.filter((r) => r.status === 'overdue').reduce((t, r) => t + r.penalty, 0);
  // проценты, оплаченные «Очередным платежом» вперёд, за непрошедшие дни возвращаются (уменьшают сумму к оплате)
  const refund = unusedInterest(loan, schedule, today);
  const total = loan.principal_balance + interest + penalty - refund;
  return { principal: loan.principal_balance, interest, penalty, refund, total };
}

/** Неиспользованная часть процентов оплаченного заранее платежа: пропорционально дням от сегодня до его даты. */
function unusedInterest(loan, schedule, today) {
  const lastPaid = String(loan.last_paid_date).slice(0, 10);
  if (lastPaid <= today) return 0;
  const i = schedule.findIndex((r) => r.status === 'paid' && String(r.due_date).slice(0, 10) === lastPaid);
  if (i < 0) return 0;
  const start = i > 0 ? String(schedule[i - 1].due_date).slice(0, 10) : String(loan.opened_date).slice(0, 10);
  const period = daysBetween(start, lastPaid);
  return period > 0 ? Math.round((schedule[i].interest * daysBetween(today, lastPaid)) / period) : 0;
}

/**
 * Очередной платёж раньше срока: ближайший неоплаченный платёж графика (просроченный - вместе с пеней)
 * списывается сегодня и считается оплаченным, следующая дата платежа сдвигается на следующий по графику месяц.
 * Проценты в плановом платеже начислены по дату платежа, поэтому last_paid_date = дата платежа.
 * @param {number} userId
 * @param {number} loanId
 */
export async function payNext(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new NotFoundError('Кредит не найден');
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const row = schedule.find((r) => r.status === 'overdue' || r.status === 'planned');
    if (!row) throw new BusinessError('Неоплаченных платежей нет');
    const due = String(row.due_date).slice(0, 10);
    let penalty = row.penalty;
    if (row.status === 'overdue') {
      const penaltyPercent = await settingsModel.getNumber('loan.penalty_percent_day', db);
      const days = daysBetween(row.penalty_from ? String(row.penalty_from).slice(0, 10) : due, today);
      if (days > 0) penalty += percentOf((row.principal + row.interest) * days, penaltyPercent);
    }
    const total = row.principal + row.interest + penalty;
    if (!(await canPay(db, loan.payout_account_id, total)))
      throw new BusinessError(`На счёте не хватает денег: нужно ${money(total)}`, 'insufficient_funds');
    await chargeInstallment(db, loan, row, penalty, userId);
    await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: today, penalty, penalty_from: null });
    const principalBalance = loan.principal_balance - row.principal;
    const patch = { principal_balance: principalBalance, last_paid_date: due > today ? due : today };
    const left = schedule.filter((r) => r.id !== row.id && (r.status === 'planned' || r.status === 'overdue'));
    if (!left.length && principalBalance === 0) {
      patch.status = 'closed';
      patch.closed_date = today;
      await accountModel.close(db, loan.account_id);
    }
    await loanModel.updateLoan(db, loan.id, patch);
    const next = left[0] ? String(left[0].due_date).slice(0, 10) : null;
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Платёж по кредиту внесён',
        body: `Договор № ${loan.id}: ${money(total)} за ${formatDate(due)}.${next ? ` Следующий платёж ${formatDate(next)}.` : ' Кредит погашен.'}`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.pay_next', entity: 'loan', entityId: loan.id, details: { no: row.no, total } },
      db
    );
    return { paid: total, due, next, closed: patch.status === 'closed' };
  });
}

/** Полное досрочное погашение. */
export async function repayFull(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new NotFoundError('Кредит не найден');
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const q = quoteFull(loan, schedule, today);
    const income = await ensureInternalAccount(db, 'income', 'BYN');
    const entries = [{ debit: loan.payout_account_id, credit: loan.account_id, amount: q.principal, currency: 'BYN' }];
    if (q.interest + q.penalty > 0)
      entries.push({
        debit: loan.payout_account_id,
        credit: income.id,
        amount: q.interest + q.penalty,
        currency: 'BYN'
      });
    if (q.refund > 0)
      entries.push({ debit: income.id, credit: loan.payout_account_id, amount: q.refund, currency: 'BYN' });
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
        body: `Договор № ${loan.id}: списано ${money(q.total)}`,
        link: '/loans'
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.payoff', entity: 'loan', entityId: loan.id, details: { total: q.total } },
      db
    );
    return q;
  });
}

/**
 * Частичное досрочное погашение: гасится часть долга и проценты за прошедшие дни.
 * mode 'term' сокращает срок при прежнем платеже, 'payment' уменьшает платёж при прежнем сроке.
 * @param {number} userId
 * @param {number} loanId
 * @param {{amount:number, mode:'term'|'payment'}} p amount: сумма в погашение долга, копейки
 */
export async function repayPartial(userId, loanId, { amount, mode }) {
  const client = await verifiedClient(userId);
  if (!['term', 'payment'].includes(mode))
    throw new ValidationError({ mode: 'Выберите, что уменьшить: срок или платёж' });
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new NotFoundError('Кредит не найден');
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const schedule = await loanModel.schedule(loan.id, db);
    if (schedule.some((r) => r.status === 'overdue')) throw new BusinessError('Сначала погасите просроченные платежи');
    if (!Number.isSafeInteger(amount) || amount <= 0)
      throw new ValidationError({ amount: 'Введите сумму больше нуля' });
    if (amount >= loan.principal_balance)
      throw new ValidationError({ amount: 'Сумма не меньше остатка долга. Выберите полное погашение' });

    const today = await bankDate(db);
    // после «Очередного платежа» проценты оплачены вперёд, по дату того платежа: за этот период не берём их снова
    const lastPaid = String(loan.last_paid_date).slice(0, 10);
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

    const remaining = schedule.filter((r) => r.status === 'planned');
    const newBalance = loan.principal_balance - amount;
    const nextDue = String(remaining[0].due_date).slice(0, 10);
    const currentPayment =
      loan.schedule_type === 'annuity'
        ? remaining[0].principal + remaining[0].interest
        : Math.floor(loan.principal_balance / remaining.length);
    const rows = rebuildAfterPrepayment({
      balance: newBalance,
      annualPercent: Number(loan.rate_percent),
      type: loan.schedule_type,
      mode,
      dueDates: remaining.map((r) => String(r.due_date).slice(0, 10)),
      currentPayment,
      firstNo: remaining[0].no,
      firstInterest: interestForPeriod(newBalance, Number(loan.rate_percent), paidThrough, nextDue)
    });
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
