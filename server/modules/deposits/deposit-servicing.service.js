import { withSavepoint } from '../../db/pool.js';
import { addMonths } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import * as accountModel from '../accounts/account.model.js';
import * as depositModel from './deposit.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';

/*
 * Обслуживание вкладов при закрытии операционного дня: начисление процентов (капитализация или выплата
 * на текущий счёт) и возврат вклада в день окончания срока. Оформление и досрочное закрытие - deposit.service.js.
 */

/** Ближайшая дата начисления: ежемесячная годовщина открытия, но не позже окончания срока. */
function nextPayoutDate(deposit, periodsDone) {
  const next = addMonths(deposit.opened_date, periodsDone + 1);
  return next < deposit.maturity_date ? next : deposit.maturity_date;
}

/**
 * Начисляет проценты и закрывает вклады, у которых наступили даты. Вызывается при закрытии операционного дня.
 * @param {import('../../db/pool.js').Db} db
 * @param {string} date банковская дата, по которую (включительно) нужно выполнить начисления
 * @returns {Promise<{payouts:number, matured:number}>}
 */
export async function processDeposits(db, date) {
  let payouts = 0;
  let matured = 0;
  const due = await depositModel.lockActiveDue(db, date);
  let failed = 0;
  for (const deposit of due) {
    // каждый вклад в своей точке сохранения: ошибка по одному вкладу (например, счёт заблокирован) не отменяет день,
    // вклад остаётся активным и обрабатывается при следующем закрытии дня
    const result = await withSavepoint(db, async () => {
      const counts = { payouts: 0, matured: 0 };
      let { paid_until: paidUntil, periods_done: periods, interest_total: total } = deposit;
      for (;;) {
        const eventDate = nextPayoutDate(deposit, periods);
        if (eventDate > date) break;
        const account = await accountModel.findById(deposit.account_id, db);
        const interest = interestForPeriod(account.balance, Number(deposit.rate_percent), paidUntil, eventDate);
        if (interest > 0) {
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
          total += interest;
          counts.payouts += 1;
          await notify(
            deposit.user_id,
            {
              type: 'deposit',
              title: 'Начислены проценты по вкладу',
              body: money(interest, deposit.currency),
              link: `/deposits/${deposit.id}`
            },
            db
          );
        }
        paidUntil = eventDate;
        periods += 1;
        if (eventDate >= deposit.maturity_date) {
          const body = (await accountModel.findById(deposit.account_id, db)).balance;
          await ledgerService.post(
            {
              type: 'deposit_return',
              description: `Возврат вклада № ${deposit.id}`,
              entries: [
                {
                  debit: deposit.account_id,
                  credit: deposit.payout_account_id,
                  amount: body,
                  currency: deposit.currency
                }
              ]
            },
            db
          );
          await accountModel.close(db, deposit.account_id);
          await depositModel.close(db, deposit.id, 'closed', eventDate, total);
          await notify(
            deposit.user_id,
            {
              type: 'deposit',
              title: 'Вклад закрыт по окончании срока',
              body: `Возвращено ${money(body, deposit.currency)} на текущий счёт`,
              link: `/deposits/${deposit.id}`
            },
            db
          );
          counts.matured += 1;
          break;
        }
        await depositModel.saveProgress(db, deposit.id, { paidUntil, periodsDone: periods, interestTotal: total });
      }
      return counts;
    });
    if (result.ok) {
      payouts += result.value.payouts;
      matured += result.value.matured;
    } else {
      failed += 1;
    }
  }
  return { payouts, matured, failed };
}
