import { addDays, daysBetween, parsePeriod } from '../../shared/dates.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import * as reportModel from './report.model.js';
import { BALANCE_NAMES } from '../accounts/account.service.js';

/** Ведомость строится не больше чем за два года. */
const MAX_TRIAL_DAYS = 731;
/** Окно для счётчика операций в показателях. */
const OPERATIONS_WINDOW_DAYS = 30;
/** Корзины просрочки по дням (dpd); верхняя граница последней - просто большое число. */
const OVERDUE_BUCKETS = [
  ['1-30 дней', 1, 30],
  ['31-60 дней', 31, 60],
  ['61-90 дней', 61, 90],
  ['Более 90 дней', 91, 100000]
];

/**
 * Оборотно-сальдовая ведомость за период по балансовым счетам в одной валюте.
 * Остаток считается как обороты по Кт минус обороты по Дт, как и везде в системе.
 * Контроль двойной записи - обороты по Дт и по Кт равны, а сумма остатков всех счетов
 * на начало и на конец периода равна нулю.
 */
export async function trialBalance({ from, to, currency = 'BYN' } = {}) {
  ({ from, to } = parsePeriod(
    { from, to },
    { to: await bankDate(), from: (to) => `${to.slice(0, 8)}01`, maxDays: MAX_TRIAL_DAYS }
  ));
  const lines = (await reportModel.turnoversByBalanceCode({ from, to, currency })).map((r) => ({
    ...r,
    name: BALANCE_NAMES[r.code] ?? 'Прочие счета',
    closing: r.opening + r.credit - r.debit
  }));
  const total = lines.reduce(
    (t, l) => ({
      opening: t.opening + l.opening,
      debit: t.debit + l.debit,
      credit: t.credit + l.credit,
      closing: t.closing + l.closing
    }),
    { opening: 0, debit: 0, credit: 0, closing: 0 }
  );
  return {
    from,
    to,
    currency,
    lines,
    total,
    balanced: total.debit === total.credit && total.opening === 0 && total.closing === 0
  };
}

/** Просроченные кредиты по корзинам дней просрочки (от самого раннего просроченного платежа). */
async function overdueByBuckets(today) {
  const buckets = OVERDUE_BUCKETS.map(([name, min, max]) => ({ name, min, max, count: 0, principal: 0 }));
  let overduePrincipal = 0;
  for (const o of await reportModel.overdueLoans()) {
    const dpd = daysBetween(o.firstDue, today);
    overduePrincipal += o.principal;
    const b = buckets.find((x) => dpd >= x.min && dpd <= x.max);
    if (b) {
      b.count += 1;
      b.principal += o.principal;
    }
  }
  return { buckets, overduePrincipal };
}

/** Показатели кредитного портфеля, вкладов, оборотов и доходов. */
export async function portfolio() {
  const today = await bankDate();
  const loans = await reportModel.activeLoansTotal();
  const { buckets, overduePrincipal } = await overdueByBuckets(today);
  const since = addDays(today, -OPERATIONS_WINDOW_DAYS);
  return {
    today,
    loans: {
      ...loans,
      overduePrincipal,
      overdueShare: loans.principal ? Math.round((overduePrincipal / loans.principal) * 1000) / 10 : 0,
      buckets
    },
    deposits: await reportModel.activeDepositsByCurrency(),
    operations: {
      count30: await reportModel.clientOperationsSince(since),
      byType: await reportModel.documentsByType(since)
    },
    income: (await reportModel.internalBalances('income')).map((i) => ({ currency: i.currency, amount: i.balance })),
    expense: (await reportModel.internalBalances('expense')).map((i) => ({ currency: i.currency, amount: -i.balance }))
  };
}
