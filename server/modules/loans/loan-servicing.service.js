import { withSavepoint } from '../../db/pool.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { percentOf, money } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import { notify } from '../notifications/notification.service.js';
import * as ledgerService from '../ledger/ledger.service.js';

// Что происходит с кредитами при закрытии операционного дня - списываем платежи по графику,
// переводим неоплаченные в просрочку и начисляем пеню, закрываем погашенные кредиты и напоминаем о платежах.

const isUnpaid = (row) => row.status === 'planned' || row.status === 'overdue';

const loanNotice = (loan, title, body, db) =>
  notify(loan.user_id, { type: 'loan', title, body, link: `/loans/${loan.id}` }, db);

/** Списывает один платёж графика. Долг - на ссудный счёт, проценты и пеня - в доходы банка. */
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
 * Пеня по платежу на дату. К уже начисленной пене добавляется процент в день от суммы платежа
 * за каждый день просрочки с прошлого начисления (а если начислений ещё не было - с даты платежа).
 */
export function penaltyOn(row, date, percentPerDay) {
  if (row.status !== 'overdue') return row.penalty;
  const days = daysBetween(row.penalty_from ?? row.due_date, date);
  return days > 0 ? row.penalty + percentOf((row.principal + row.interest) * days, percentPerDay) : row.penalty;
}

/** Хватит ли на счёте свободных денег (без резервов и неснижаемого остатка). */
async function canPay(db, accountId, amount) {
  const account = await accountModel.findById(accountId, db);
  if (account.status !== 'open') return false;
  const held = await accountModel.heldAmount(db, accountId);
  return account.balance - held - account.min_balance >= amount;
}

/**
 * Обслуживание всех действующих кредитов при закрытии дня.
 * Наступил срок платежа - списываем его со счёта клиента. Денег не хватает - платёж становится просроченным,
 * каждый день по нему растёт пеня, а списать его пробуем снова при следующем закрытии дня.
 * @param {import('../../db/pool.js').Db} db
 * @param {string} date
 * @returns {Promise<{paid:number, overdue:number, closed:number, failed:number}>}
 */
export async function processLoans(db, date) {
  const penaltyPercent = await settingsModel.getNumber('loan.penalty_percent_day', db);
  const stats = { paid: 0, overdue: 0, closed: 0, failed: 0 };
  for (const loan of await loanModel.lockActiveLoans(db)) {
    // Каждый кредит в своей точке сохранения - если с одним что-то не так (например, счёт заблокирован),
    // день всё равно закрывается, а этот кредит попробуем снова завтра.
    const result = await withSavepoint(db, () => serviceLoan(db, loan, date, penaltyPercent));
    if (!result.ok) {
      stats.failed += 1;
      continue;
    }
    for (const key of ['paid', 'overdue', 'closed']) stats[key] += result.value[key];
  }
  return stats;
}

/** Списывает или переводит в просрочку платежи одного кредита, срок которых наступил. */
async function serviceLoan(db, loan, date, penaltyPercent) {
  const counts = { paid: 0, overdue: 0, closed: 0 };
  let balance = loan.principal_balance;
  let paidUntil = null;
  // Платежи гасим строго по порядку. Если на ранний не хватило денег, поздние тоже не трогаем:
  // иначе дата последней оплаты уехала бы вперёд и проценты по раннему платежу потерялись бы.
  let stuck = false;

  for (const row of await loanModel.dueInstallments(db, loan.id, date)) {
    const penalty = penaltyOn(row, date, penaltyPercent);
    const total = row.principal + row.interest + penalty;

    if (!stuck && (await canPay(db, loan.payout_account_id, total))) {
      await chargeInstallment(db, loan, row, penalty);
      await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: date, penalty, penalty_from: null });
      balance -= row.principal;
      paidUntil = row.due_date;
      counts.paid += 1;
      const withPenalty = penalty ? `, в том числе пеня ${money(penalty)}` : '';
      await loanNotice(loan, 'Списан платёж по кредиту', `Договор № ${loan.id}: ${money(total)}${withPenalty}`, db);
      continue;
    }

    stuck = true;
    await loanModel.markInstallment(db, row.id, { status: 'overdue', penalty, penalty_from: date });
    // О просрочке пишем один раз, в день, когда платёж впервые не прошёл.
    if (row.status === 'planned') {
      await loanNotice(
        loan,
        'Просрочен платёж по кредиту',
        `Договор № ${loan.id}: на счёте не хватило ${money(total)}. Пополните счёт, начисляется пеня.`,
        db
      );
    }
    counts.overdue += 1;
  }

  if (paidUntil) {
    const patch = { principal_balance: balance, last_paid_date: paidUntil };
    const left = (await loanModel.schedule(loan.id, db)).filter(isUnpaid);
    if (left.length === 0 && balance === 0) {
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
 * Напоминания о платежах - за 3 дня до даты, по одному на каждый платёж.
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
