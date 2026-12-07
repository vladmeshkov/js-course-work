import { withSavepoint } from '../../db/pool.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { percentOf } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';

/*
 * Обслуживание кредитов при закрытии операционного дня: списание платежей по графику, просрочка и пеня,
 * закрытие погашенных кредитов, напоминания о платеже.
 */

async function chargeInstallment(db, loan, row, penalty, initiatedBy = null) {
  const income = await ensureInternalAccount(db, 'income', 'BYN');
  const entries = [];
  if (row.principal > 0)
    entries.push({ debit: loan.payout_account_id, credit: loan.account_id, amount: row.principal, currency: 'BYN' });
  if (row.interest + penalty > 0)
    entries.push({ debit: loan.payout_account_id, credit: income.id, amount: row.interest + penalty, currency: 'BYN' });
  await ledgerService.post(
    { type: 'loan_payment', description: `Платёж по кредиту, договор № ${loan.id}, № ${row.no}`, initiatedBy, entries },
    db
  );
}

/**
 * Пеня по платежу на дату: к уже начисленной добавляется процент в день от суммы платежа
 * за дни просрочки с последнего начисления (или с даты платежа).
 */
export function penaltyOn(row, date, percentPerDay) {
  if (row.status !== 'overdue') return row.penalty;
  const days = daysBetween(row.penalty_from ?? row.due_date, date);
  return days > 0 ? row.penalty + percentOf((row.principal + row.interest) * days, percentPerDay) : row.penalty;
}

async function canPay(db, accountId, amount) {
  const account = await accountModel.findById(accountId, db);
  if (account.status !== 'open') return false;
  return account.balance - (await accountModel.heldAmount(db, accountId)) - account.min_balance >= amount;
}

/**
 * Обслуживание кредитов при закрытии операционного дня.
 * Платёж, срок которого наступил, списывается со счёта клиента. Если денег не хватает, платёж уходит на просрочку,
 * по нему каждый день начисляется пеня, а списание повторяется при следующих закрытиях дня.
 * @param {import('../../db/pool.js').Db} db
 * @param {string} date
 * @returns {Promise<{paid:number, overdue:number, closed:number, failed:number}>}
 */
export async function processLoans(db, date) {
  const penaltyPercent = await settingsModel.getNumber('loan.penalty_percent_day', db);
  const stats = { paid: 0, overdue: 0, closed: 0, failed: 0 };
  for (const loan of await loanModel.lockActiveLoans(db)) {
    // каждый кредит в своей точке сохранения: ошибка по одному кредиту (например, счёт заблокирован)
    // не отменяет закрытие дня, кредит обрабатывается при следующем закрытии
    const result = await withSavepoint(db, () => serviceLoan(db, loan, date, penaltyPercent));
    if (!result.ok) {
      stats.failed += 1;
      continue;
    }
    for (const key of ['paid', 'overdue', 'closed']) stats[key] += result.value[key];
  }
  return stats;
}

/** Платежи одного кредита, срок которых наступил к дате закрытия дня. */
async function serviceLoan(db, loan, date, penaltyPercent) {
  const counts = { paid: 0, overdue: 0, closed: 0 };
  let principalBalance = loan.principal_balance;
  let paidLast = null;
  // платежи гасятся строго по порядку: если на ранний платёж денег не хватило, поздние не списываются,
  // иначе проценты по раннему платежу никогда не будут взысканы (last_paid_date ушла бы вперёд)
  let blocked = false;
  for (const row of await loanModel.dueInstallments(db, loan.id, date)) {
    const penalty = penaltyOn(row, date, penaltyPercent);
    const total = row.principal + row.interest + penalty;
    if (!blocked && (await canPay(db, loan.payout_account_id, total))) {
      await chargeInstallment(db, loan, row, penalty);
      await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: date, penalty, penalty_from: null });
      principalBalance -= row.principal;
      paidLast = row.due_date;
      counts.paid += 1;
      await notify(
        loan.user_id,
        {
          type: 'loan',
          title: 'Списан платёж по кредиту',
          body: `Договор № ${loan.id}: ${money(total)}${penalty ? `, в том числе пеня ${money(penalty)}` : ''}`,
          link: `/loans/${loan.id}`
        },
        db
      );
    } else {
      blocked = true;
      await loanModel.markInstallment(db, row.id, { status: 'overdue', penalty, penalty_from: date });
      if (row.status === 'planned') {
        await notify(
          loan.user_id,
          {
            type: 'loan',
            title: 'Просрочен платёж по кредиту',
            body: `Договор № ${loan.id}: на счёте не хватило ${money(total)}. Пополните счёт, начисляется пеня.`,
            link: `/loans/${loan.id}`
          },
          db
        );
      }
      counts.overdue += 1;
    }
  }
  if (paidLast) {
    const patch = { principal_balance: principalBalance, last_paid_date: paidLast };
    const left = (await loanModel.schedule(loan.id, db)).filter(
      (r) => r.status === 'planned' || r.status === 'overdue'
    );
    if (!left.length && principalBalance === 0) {
      patch.status = 'closed';
      patch.closed_date = date;
      await accountModel.close(db, loan.account_id);
      counts.closed += 1;
    }
    await loanModel.updateLoan(db, loan.id, patch);
  }
  return counts;
}

/**
 * Напоминания о предстоящих платежах: за 3 дня до даты платежа, один раз по каждому платежу.
 * @returns {Promise<number>} сколько напоминаний отправлено
 */
export async function sendReminders(db, date) {
  const rows = await loanModel.installmentsToRemind(db, date);
  for (const r of rows) {
    await notify(
      r.user_id,
      {
        type: 'loan',
        title: 'Скоро платёж по кредиту',
        body: `Договор № ${r.loan_id}: ${money(r.principal + r.interest)} до ${formatDate(r.due_date)}. Проверьте остаток на счёте.`,
        link: `/loans/${r.loan_id}`
      },
      db
    );
    await loanModel.markReminded(db, r.id);
  }
  return rows.length;
}

export { canPay, chargeInstallment };
