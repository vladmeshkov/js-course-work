import { opIconOf } from '../../../lib/icons.js';
import { api, ApiError } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';

/** Дата «ГГГГ-ММ-ДД» из года, месяца (с нуля) и дня; переполнение месяца и дня Date.UTC переносит сам. */
const ymd = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/**
 * Быстрые периоды: этот и прошлый месяц, три месяца, год. Считаются от банковской даты (statement.today),
 * а не от часов компьютера: операции проводятся по банковской дате, она может уйти вперёд после закрытия дней.
 */
function presets(today) {
  const [y, m, d] = today.split('-').map(Number);
  const month = m - 1;
  return [
    ['Этот месяц', ymd(y, month, 1), today],
    ['Прошлый месяц', ymd(y, month - 1, 1), ymd(y, month, 0)],
    ['3 месяца', ymd(y, month - 2, 1), today],
    ['Год', ymd(y - 1, month, d), today]
  ];
}

/** Выписка по счёту: фильтры (счёт, период, вид операций) и талон с операциями по дням. */
export default async function page({ params, query, navigate }) {
  const path = `/accounts/${params.id}/statement`;
  const v = await view(import.meta.url, 'account-statement.html');
  let data;
  let errors = {};
  let kind = ['in', 'out'].includes(query.kind) ? query.kind : '';
  try {
    data = await api.get(path, { from: query.from, to: query.to });
  } catch (error) {
    // неверный период: показываем выписку по умолчанию и сообщение у поля
    if (!(error instanceof ApiError) || error.code !== 'validation') throw error;
    errors = error.fields;
    kind = '';
    data = await api.get(path);
  }
  const { statement, accounts } = data;
  const acc = statement.account;
  const base = `/accounts/${acc.id}/statement`;
  // при ошибке в полях остаются введённые даты, а выписка показана за период по умолчанию
  const failed = Object.keys(errors).length > 0;
  const inFrom = failed && query.from ? query.from : statement.from;
  const inTo = failed && query.to ? query.to : statement.to;
  const shownOps = statement.operations.filter((o) => !kind || (kind === 'in' ? o.amount > 0 : o.amount < 0));
  const groups = [];
  for (const o of shownOps) {
    const d = String(o.date).slice(0, 10);
    let g = groups[groups.length - 1];
    if (!g || g.d !== d) {
      g = { d, rows: [] };
      groups.push(g);
    }
    g.rows.push(o);
  }
  const period = `from=${statement.from}&to=${statement.to}`;
  return {
    title: 'Выписка по счёту',
    body: v.render({
      account: acc,
      accountHref: `/accounts/${acc.id}`,
      accountChips:
        accounts.length > 1
          ? accounts.map((a) => ({
              title: a.title,
              current: a.id === acc.id ? 'page' : 'false',
              href: `/accounts/${a.id}/statement?${period}`
            }))
          : null,
      presets: presets(statement.today).map(([title, from, to]) => ({
        title,
        current: from === statement.from && to === statement.to ? 'page' : 'false',
        href: `${base}?from=${from}&to=${to}${kind ? '&kind=' + kind : ''}`
      })),
      kinds: [
        ['', 'Все'],
        ['in', 'Поступления'],
        ['out', 'Списания']
      ].map(([code, title]) => ({
        title,
        current: kind === code ? 'page' : 'false',
        href: `${base}?${period}${code ? '&kind=' + code : ''}`
      })),
      inFrom,
      inTo,
      periodError: errors.from ?? '',
      subtitle: `${formatIban(acc.iban)}, ${dmy(statement.from)} – ${dmy(statement.to)}`,
      opening: formatAmount(statement.opening),
      closing: `${formatAmount(statement.closing)} ${acc.currency}`,
      days: groups.map((g) => ({
        date: dmy(g.d),
        rows: g.rows.map((o) => ({
          op: opIconOf(o.type, o.description, o.amount > 0),
          description: o.description,
          balance: `Остаток ${formatAmount(o.balance)}`,
          amountClass: `stmt__amt${o.amount > 0 ? ' text-good' : ''}`,
          amount: `${o.amount > 0 ? '+' : ''}${formatAmount(o.amount)}`
        }))
      })),
      credit: formatAmount(statement.credit),
      debit: formatAmount(statement.debit),
      countLabel: kind ? 'Показано операций' : 'Операций',
      count: shownOps.length,
      xlsxHref: `/api${base}.xlsx?${period}`,
      pdfHref: `/api${base}.pdf?${period}`
    }),
    mount(root) {
      // свои даты: переход на ту же страницу с новым периодом (вид операций сохраняется)
      root.querySelector('#stmt-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const f = event.currentTarget;
        navigate(
          `${base}?from=${encodeURIComponent(f.from.value)}&to=${encodeURIComponent(f.to.value)}${kind ? '&kind=' + kind : ''}`
        );
      });
    }
  };
}
