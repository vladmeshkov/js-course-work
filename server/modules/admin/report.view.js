import { formatDate } from '../../shared/dates.js';
import { amountPlain } from '../../shared/money.js';
import { buildXlsx } from '../../shared/xlsx.js';

/*
 * Представления оборотно-сальдовой ведомости (данные готовит report.service.js -> trialBalance).
 */

/** CSV ведомости - разделитель «;», числа с десятичной запятой, чтобы файл открывался в Excel. */
export function trialCsv(report) {
  const n = amountPlain;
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
  // метка BOM - без неё Excel открывает UTF-8 как однобайтовую кодировку
  return '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

/**
 * Ведомость в Excel в бухгалтерской форме - сальдо и обороты отдельно по дебету и кредиту.
 * Остаток «Кт минус Дт» меньше нуля - дебетовое сальдо (активные счета - касса, корсчёт, кредиты), больше - кредитовое.
 */
export function trialXlsx(report) {
  // в ведомости отрицательный остаток идёт в колонку Дт, положительный в Кт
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
