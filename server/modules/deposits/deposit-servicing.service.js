import { withSavepoint } from '../../db/pool.js';
import { addMonths } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import * as accountModel from '../accounts/account.model.js';
import * as depositModel from './deposit.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';

// Что происходит с вкладами при закрытии операционного дня - начисляем проценты (к вкладу или на текущий счёт)
// и возвращаем вклад, когда закончился срок. Открытие и досрочное закрытие - в deposit.service.js.
// Проценты - Дт расходы банка, Кт счёт вклада или текущий счёт. Возврат - Дт счёт вклада, Кт текущий счёт.

const depositNotice = (deposit, title, body, db) =>
  notify(deposit.user_id, { type: 'deposit', title, body, link: `/deposits/${deposit.id}` }, db);

/** Следующая дата начисления - тот же день месяца, что и открытие, но не позже конца срока. */
function nextPayoutDate(deposit, periodsDone) {
  const next = addMonths(deposit.opened_date, periodsDone + 1);
  return next < deposit.maturity_date ? next : deposit.maturity_date;
}

/**
 * Начисляет проценты и закрывает вклады, у которых подошли даты.
 * @param {import('../../db/pool.js').Db} db
 * @param {string} date банковская дата закрываемого дня (включительно)
 * @returns {Promise<{payouts:number, matured:number, failed:number}>}
 */
export async function processDeposits(db, date) {
  const stats = { payouts: 0, matured: 0, failed: 0 };
  for (const deposit of await depositModel.lockActiveDue(db, date)) {
    // Каждый вклад в своей точке сохранения - если с одним что-то не так (например, счёт заблокирован),
    // день всё равно закрывается, а вклад остаётся открытым до следующей попытки.
    const result = await withSavepoint(db, () => serviceDeposit(db, deposit, date));
    if (!result.ok) {
      stats.failed += 1;
      continue;
    }
    stats.payouts += result.value.payouts;
    stats.matured += result.value.matured;
  }
  return stats;
}

/**
 * Проходит по всем датам начисления вклада, которые наступили к date. Обычно это одна дата,
 * но если день долго не закрывали, наберётся несколько месяцев - начисляем за каждый по очереди.
 */
async function serviceDeposit(db, deposit, date) {
  const counts = { payouts: 0, matured: 0 };
  let { paid_until: paidUntil, periods_done: periods, interest_total: total } = deposit;

  while (nextPayoutDate(deposit, periods) <= date) {
    const eventDate = nextPayoutDate(deposit, periods);
    const interest = await payInterest(db, deposit, paidUntil, eventDate);
    if (interest > 0) {
      total += interest;
      counts.payouts += 1;
    }
    paidUntil = eventDate;
    periods += 1;

    if (eventDate >= deposit.maturity_date) {
      await returnDeposit(db, deposit, eventDate, total);
      counts.matured += 1;
      break;
    }
    await depositModel.saveProgress(db, deposit.id, { paidUntil, periodsDone: periods, interestTotal: total });
  }
  return counts;
}

/** Проценты за период с from по to. С капитализацией - на счёт вклада, без неё - на текущий счёт. */
async function payInterest(db, deposit, from, to) {
  const account = await accountModel.findById(deposit.account_id, db);
  const interest = interestForPeriod(account.balance, Number(deposit.rate_percent), from, to);
  if (interest <= 0) return 0;

  const expense = await ensureInternalAccount(db, 'expense', deposit.currency);
  const target = deposit.capitalization ? deposit.account_id : deposit.payout_account_id;
  await ledgerService.post(
    {
      type: 'deposit_interest',
      description: `Проценты по вкладу № ${deposit.id}`,
      entries: [{ debit: expense.id, credit: target, amount: interest, currency: deposit.currency }]
    },
    db
  );
  await depositNotice(deposit, 'Начислены проценты по вкладу', money(interest, deposit.currency), db);
  return interest;
}

/** Срок вышел - всё, что лежит на счёте вклада, возвращаем на текущий счёт и закрываем договор. */
async function returnDeposit(db, deposit, date, interestTotal) {
  const amount = (await accountModel.findById(deposit.account_id, db)).balance;
  await ledgerService.post(
    {
      type: 'deposit_return',
      description: `Возврат вклада № ${deposit.id}`,
      entries: [{ debit: deposit.account_id, credit: deposit.payout_account_id, amount, currency: deposit.currency }]
    },
    db
  );
  await accountModel.close(db, deposit.account_id);
  await depositModel.close(db, deposit.id, 'closed', date, interestTotal);
  await depositNotice(
    deposit,
    'Вклад закрыт по окончании срока',
    `Возвращено ${money(amount, deposit.currency)} на текущий счёт`,
    db
  );
}
