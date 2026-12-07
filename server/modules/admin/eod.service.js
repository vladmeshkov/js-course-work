import { withTransaction } from '../../db/pool.js';
import { addDays } from '../../shared/dates.js';
import { advanceBankDate } from '../../shared/bank-date.js';
import { BusinessError } from '../../shared/errors.js';
import * as auditService from '../audit/audit.service.js';
import * as depositServicing from '../deposits/deposit-servicing.service.js';
import * as loanServicing from '../loans/loan-servicing.service.js';
import * as interbankService from '../transfers/interbank.service.js';
import * as paymentService from '../payments/payment.service.js';
import * as ledgerService from '../ledger/ledger.service.js';

/*
 * Закрытие операционного дня. Банковская дата переводится на +1 день,
 * после чего выполняются процедуры, срок которых наступил к новой дате.
 * Порядок шагов (по мере появления модулей): вклады, кредиты, пеня, автоплатежи, холды,
 * контроль оборотно-сальдовой ведомости.
 */

/**
 * @param {number} userId
 * @returns {Promise<{date:string, deposits:{payouts:number, matured:number, failed:number}, loans:{paid:number, overdue:number, closed:number, failed:number}}>}
 */
export function closeDay(userId) {
  return withTransaction(async (db) => {
    const date = await advanceBankDate(db, (today) => addDays(today, 1));

    const deposits = await depositServicing.processDeposits(db, date);
    const loans = await loanServicing.processLoans(db, date);
    const autopayments = await paymentService.processAutopayments(db, date);
    const reminders = await loanServicing.sendReminders(db, date);
    const clearing = await interbankService.processClearing(db, date);

    for (const row of await ledgerService.trialBalance(db)) {
      if (!row.ok) throw new BusinessError(`Нарушена двойная запись в валюте ${row.currency}: день не закрыт`);
    }
    await auditService.log(
      { userId, action: 'eod.close_day', details: { date, deposits, loans, autopayments, reminders, clearing } },
      db
    );
    return { date, deposits, loans, autopayments, clearing };
  });
}

/** Для демонстрации: закрывает подряд несколько дней. */
export const MAX_EOD_DAYS = 400;

/**
 * Закрывает подряд несколько дней (для показа): от 1 до MAX_EOD_DAYS, нечисловое значение -> один день.
 * @returns итог последнего дня и число закрытых дней (days)
 */
export async function advanceDays(userId, count) {
  const days = Math.min(Math.max(Math.trunc(Number(count)) || 1, 1), MAX_EOD_DAYS);
  let last;
  for (let i = 0; i < days; i++) last = await closeDay(userId);
  return { ...last, days };
}

export { currentBankDate } from '../../shared/bank-date.js';
