import { api, query, ApiError } from '../../../lib/api.js';
import { bindForm } from '../../../lib/ui.js';
import { view } from '../../../lib/view.js';
import { formatAmount, percent } from '../../../lib/format.js';
import { replaceUrl } from '../admin-ui.js';
import { CURRENCIES } from '../../../currencies.js';
import { documentLabel } from '../../../lib/labels.js';

const fileHref = (trial, currency, ext) =>
  `/api/admin/reports/trial.${ext}${query({ from: trial.from, to: trial.to, currency })}`;

/** Все суммы строки в «1 234,56». */
const fmt = (row) => Object.fromEntries(Object.entries(row).map(([k, value]) => [k, formatAmount(value)]));

/** Данные шаблона report - ведомость, показатели портфеля и операции, всё, что обновляется при смене периода. */
function reportData({ trial, portfolio, currency }) {
  const { loans } = portfolio;
  return {
    currency,
    lines: trial.lines.map((l) => ({
      code: l.code,
      name: l.name,
      ...fmt({ opening: l.opening, debit: l.debit, credit: l.credit, closing: l.closing })
    })),
    total: fmt(trial.total),
    balanceClass: `mt10 m0 ${trial.balanced ? 'text-good' : 'text-bad'}`,
    balanceText: trial.balanced
      ? 'Ведомость сходится: обороты по Дт равны оборотам по Кт.'
      : 'Ведомость не сходится, нужна проверка проводок.',
    loans: {
      count: loans.count,
      principal: `${formatAmount(loans.principal)} BYN`,
      overdue: `${formatAmount(loans.overduePrincipal)} BYN`,
      share: `${percent(loans.overdueShare)}%`
    },
    buckets: loans.buckets.map((b) => ({
      name: b.name,
      countText: `${b.count} кред.`,
      principal: formatAmount(b.principal)
    })),
    deposits: portfolio.deposits.map((d) => ({
      title: `${d.count} вкл., ${d.currency}`,
      total: formatAmount(d.total),
      currency: d.currency
    })),
    noFlows: !portfolio.income.length && !portfolio.expense.length,
    income: portfolio.income.map((i) => ({ title: `Доходы, ${i.currency}`, amount: formatAmount(i.amount) })),
    expense: portfolio.expense.map((i) => ({
      title: `Расходы (проценты по вкладам), ${i.currency}`,
      amount: formatAmount(i.amount)
    })),
    operations: portfolio.operations.byType.map((t) => ({
      name: documentLabel(t.type),
      countText: `${t.count} шт.`,
      byn: `${formatAmount(t.byn)} BYN`
    }))
  };
}

/** Отчёты - оборотно-сальдовая ведомость за период и валюту, портфель кредитов и вкладов, обороты по видам операций. */
export default async function page({ query: params }) {
  const v = await view(import.meta.url, 'admin-reports.html');
  let data;
  let periodError = '';
  try {
    data = await api.get('/admin/reports', params);
  } catch (error) {
    // Неверный период в адресе - показываем ведомость за период по умолчанию и сообщение об ошибке.
    if (!(error instanceof ApiError) || error.status !== 422) throw error;
    periodError = error.fields.from || error.message;
    data = await api.get('/admin/reports', { currency: params.currency });
  }
  const { trial, currency } = data;
  return {
    title: 'Отчёты',
    body: v.render({
      from: trial.from,
      to: trial.to,
      currencies: CURRENCIES.map((c) => ({ code: c, selected: c === currency })),
      xlsxHref: fileHref(trial, currency, 'xlsx'),
      csvHref: fileHref(trial, currency, 'csv'),
      report: v.part('report', reportData(data))
    }),
    mount(root) {
      const form = root.querySelector('#report-filter');
      if (periodError) {
        const slot = form.querySelector('[data-error="from"]');
        slot.textContent = periodError;
        slot.hidden = false;
      }
      bindForm(form, async (filter) => {
        const result = await api.get('/admin/reports', filter);
        root.querySelector('#report').replaceChildren(v.part('report', reportData(result)));
        form.elements.from.value = result.trial.from;
        form.elements.to.value = result.trial.to;
        root.querySelector('#xlsx-link').setAttribute('href', fileHref(result.trial, result.currency, 'xlsx'));
        root.querySelector('#csv-link').setAttribute('href', fileHref(result.trial, result.currency, 'csv'));
        replaceUrl(
          '/admin/reports',
          query({ from: result.trial.from, to: result.trial.to, currency: result.currency })
        );
      });
    }
  };
}
