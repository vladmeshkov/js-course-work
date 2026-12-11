import { opIconOf } from '../../../lib/icons.js';
import { api, ApiError, query as queryString } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { loadPager, slicePage } from '../../../lib/pager.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';

/** Дата «ГГГГ-ММ-ДД» из года, месяца (с нуля) и дня; переполнение месяца и дня Date.UTC переносит сам. */
const ymd = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/**
 * Быстрые периоды - этот и прошлый месяц, три месяца, год. Считаются от банковской даты (statement.today),
 * а не от часов компьютера - операции проводятся по банковской дате, она может уйти вперёд после закрытия дней.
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

/** Часть адреса с видом операций - поступления или списания. */
const kindParam = (kind) => (kind ? `&kind=${kind}` : '');

/** Операций на странице выписки (итоги и файлы PDF и Excel - за весь период). */
const PAGE_SIZE = 50;

/** Операции одной страницы, сгруппированные по дням. */
function daysOf(ops) {
  const groups = [];
  for (const o of ops) {
    const d = String(o.date).slice(0, 10);
    let g = groups[groups.length - 1];
    if (!g || g.d !== d) {
      g = { d, rows: [] };
      groups.push(g);
    }
    g.rows.push(o);
  }
  return groups.map((g) => ({
    date: dmy(g.d),
    rows: g.rows.map((o) => ({
      op: opIconOf(o.type, o.description, o.amount > 0),
      description: o.description,
      balance: `Остаток ${formatAmount(o.balance)}`,
      amountClass: `stmt__amt${o.amount > 0 ? ' text-good' : ''}`,
      amount: `${o.amount > 0 ? '+' : ''}${formatAmount(o.amount)}`
    }))
  }));
}

/** Выписка по счёту - фильтры (счёт, период, вид операций) и талон с операциями по дням. */
export default async function page({ params, query, navigate }) {
  const path = `/accounts/${params.id}/statement`;
  const [v, pager] = await Promise.all([view(import.meta.url, 'account-statement.html'), loadPager()]);
  let data;
  let errors = {};
  let kind = ['in', 'out'].includes(query.kind) ? query.kind : '';
  try {
    data = await api.get(path, { from: query.from, to: query.to });
  } catch (error) {
    // Неверный период - показываем выписку по умолчанию и сообщение у поля.
    if (!(error instanceof ApiError) || error.code !== 'validation') throw error;
    errors = error.fields;
    kind = '';
    data = await api.get(path);
  }
  const { statement, accounts } = data;
  const acc = statement.account;
  const base = `/accounts/${acc.id}/statement`;
  // При ошибке в полях остаются введённые даты, а выписка показана за период по умолчанию.
  const failed = Object.keys(errors).length > 0;
  const inFrom = failed && query.from ? query.from : statement.from;
  const inTo = failed && query.to ? query.to : statement.to;
  const shownOps = statement.operations.filter((o) => !kind || (kind === 'in' ? o.amount > 0 : o.amount < 0));
  // одна страница операций, сгруппированных по дням
  const opsPart = (page) => {
    const { rows, ...paging } = slicePage(shownOps, page, PAGE_SIZE);
    return {
      page: paging.page,
      node: v.part('ops', {
        days: daysOf(rows),
        pager: pager(paging, { label: 'Страницы выписки', noun: 'Операции' })
      })
    };
  };
  const first = opsPart(query.page);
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
        href: `${base}?from=${from}&to=${to}${kindParam(kind)}`
      })),
      kinds: [
        ['', 'Все'],
        ['in', 'Поступления'],
        ['out', 'Списания']
      ].map(([code, title]) => ({
        title,
        current: kind === code ? 'page' : 'false',
        href: `${base}?${period}${kindParam(code)}`
      })),
      inFrom,
      inTo,
      periodError: errors.from ?? '',
      subtitle: `${formatIban(acc.iban)}, ${dmy(statement.from)} – ${dmy(statement.to)}`,
      opening: formatAmount(statement.opening),
      closing: `${formatAmount(statement.closing)} ${acc.currency}`,
      ops: first.node,
      credit: formatAmount(statement.credit),
      debit: formatAmount(statement.debit),
      countLabel: kind ? 'Показано операций' : 'Операций',
      count: shownOps.length,
      xlsxHref: `/api${base}.xlsx?${period}`,
      pdfHref: `/api${base}.pdf?${period}`
    }),
    mount(root) {
      // Выписка уже загружена целиком, поэтому при смене страницы перерисовываем только список.
      // Номер страницы пишем в адрес, чтобы после обновления открылась та же страница.
      const keep = failed ? {} : { from: query.from, to: query.to, kind };
      const pageUrl = (page) => base + queryString({ ...keep, page: page > 1 ? page : '' });
      if (String(first.page) !== String(query.page ?? 1)) history.replaceState(null, '', pageUrl(first.page));
      const ops = root.querySelector('#stmt-ops');
      ops.addEventListener('click', (event) => {
        const button = event.target.closest('[data-page]');
        if (!button || button.disabled) return;
        const next = opsPart(button.dataset.page);
        ops.replaceChildren(next.node);
        history.replaceState(null, '', pageUrl(next.page));
        ops.scrollIntoView({ block: 'start' });
      });
      // Свои даты - открываем выписку заново за новый период, вид операций сохраняется.
      root.querySelector('#stmt-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const f = event.currentTarget;
        navigate(
          `${base}?from=${encodeURIComponent(f.from.value)}&to=${encodeURIComponent(f.to.value)}${kindParam(kind)}`
        );
      });
    }
  };
}
