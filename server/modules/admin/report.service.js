import { ValidationError } from '../../shared/errors.js';
import { addDays } from '../../shared/dates.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import { formatDate } from '../../shared/dates.js';
import { buildXlsx } from '../../shared/xlsx.js';
import * as reportModel from './report.model.js';

const BALANCE_NAMES = {
  1010: 'Касса',
  1100: 'Корреспондентский счёт, расчёты по картам',
  1210: 'Счета конвертации',
  2200: 'Ссудные счета (кредиты клиентов)',
  2400: 'Текущие счета физических лиц',
  2420: 'Накопительные счета',
  2600: 'Вклады физических лиц',
  3300: 'Расчёты с поставщиками услуг',
  5000: 'Уставный фонд',
  6000: 'Доходы банка',
  7000: 'Расходы банка (проценты по вкладам)'
};

/**
 * Оборотно-сальдовая ведомость за период по балансовым счетам в одной валюте.
 * Остаток считается как обороты по Кт минус обороты по Дт, как и везде в системе.
 * Контроль: итоги оборотов по Дт и по Кт равны, сумма входящих остатков равна сумме исходящих.
 */
export async function trialBalance({ from, to, currency = 'BYN' } = {}) {
  const today = await bankDate();
  to = to || today;
  from = from || `${to.slice(0, 8)}01`;
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to)) throw new ValidationError({ from: 'Укажите период в формате ГГГГ-ММ-ДД' });
  if (from > to) throw new ValidationError({ from: 'Дата начала позже даты окончания' });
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

/** CSV ведомости: разделитель «;», числа с десятичной запятой, чтобы файл открывался в Excel. */
export function trialBalanceCsv(report) {
  const n = (minor) => (minor / 100).toFixed(2).replace('.', ',');
  const rows = [['Счёт', 'Название', 'Остаток на начало', 'Оборот Дт', 'Оборот Кт', 'Остаток на конец']];
  for (const l of report.lines) rows.push([l.code, l.name, n(l.opening), n(l.debit), n(l.credit), n(l.closing)]);
  rows.push([
    '',
    'Итого',
    n(report.total.opening),
    n(report.total.debit),
    n(report.total.credit),
    n(report.total.closing)
  ]);
  return '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

/**
 * Ведомость в Excel в бухгалтерской форме: сальдо и обороты отдельно по дебету и кредиту.
 * Остаток «Кт минус Дт» меньше нуля - дебетовое сальдо (активные счета: касса, корсчёт, кредиты), больше - кредитовое.
 */
export function trialBalanceXlsx(report) {
  const dt = (balance) => (balance < 0 ? -balance : null);
  const kt = (balance) => (balance > 0 ? balance : null);
  const sum = (lines, f) => lines.reduce((t, l) => t + (f(l) ?? 0), 0);
  const { lines } = report;
  return buildXlsx({
    title: `Оборотно-сальдовая ведомость, ${report.currency}`,
    subtitle: `ТалерБанк, период с ${formatDate(report.from)} по ${formatDate(report.to)}. Сформировано ${formatDate(new Date().toISOString().slice(0, 10))}`,
    sheet: `ОСВ ${report.currency}`,
    columns: [
      { header: 'Счёт', width: 9 },
      { header: 'Наименование', width: 42 },
      { header: 'Сальдо на начало, Дт', width: 19, type: 'money' },
      { header: 'Сальдо на начало, Кт', width: 19, type: 'money' },
      { header: 'Оборот, Дт', width: 19, type: 'money' },
      { header: 'Оборот, Кт', width: 19, type: 'money' },
      { header: 'Сальдо на конец, Дт', width: 19, type: 'money' },
      { header: 'Сальдо на конец, Кт', width: 19, type: 'money' }
    ],
    rows: lines.map((l) => [
      l.code,
      l.name,
      dt(l.opening),
      kt(l.opening),
      l.debit,
      l.credit,
      dt(l.closing),
      kt(l.closing)
    ]),
    total: [
      '',
      'Итого',
      sum(lines, (l) => dt(l.opening)),
      sum(lines, (l) => kt(l.opening)),
      report.total.debit,
      report.total.credit,
      sum(lines, (l) => dt(l.closing)),
      sum(lines, (l) => kt(l.closing))
    ]
  });
}

/** Показатели кредитного портфеля, вкладов, оборотов и доходов. */
export async function portfolio() {
  const today = await bankDate();
  const loans = await reportModel.activeLoansTotal();
  const buckets = [
    ['1-30 дней', 1, 30],
    ['31-60 дней', 31, 60],
    ['61-90 дней', 61, 90],
    ['Более 90 дней', 91, 100000]
  ].map(([name, min, max]) => ({ name, min, max, count: 0, principal: 0 }));
  const dayMs = 86400000;
  let overduePrincipal = 0;
  for (const o of await reportModel.overdueLoans()) {
    const dpd = Math.round((Date.parse(today) - Date.parse(o.firstDue)) / dayMs);
    overduePrincipal += o.principal;
    const b = buckets.find((x) => dpd >= x.min && dpd <= x.max);
    if (b) {
      b.count += 1;
      b.principal += o.principal;
    }
  }
  const since = addDays(today, -30);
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
