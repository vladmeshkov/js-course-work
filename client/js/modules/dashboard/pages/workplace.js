import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { dmy, dateTime, formatAmount } from '../../../lib/format.js';
import { flag } from '../../../lib/flags.js';
import { actionLabel } from '../../../lib/labels.js';
import { emptyState } from '../../../lib/ui.js';

export default async function page({ session }) {
  const { bankDate, metrics, queues, admin, sections } = await api.get('/workplace');
  // один раздел уже есть в меню и в показателях, отдельная плитка для него не нужна
  const sectionsTile =
    sections.length > 1
      ? html`<div class="tile">
      <h2 class="mb10">Разделы</h2>
      <div class="shortcuts">
        ${sections.map((x) => html`<a class="shortcut" href="${x.href}"><img class="shortcut__icon" src="/img/3d/${x.icon}.webp" alt="" width="48" height="48" loading="lazy"><span><b class="shortcut__title">${x.label}</b><span class="shortcut__hint">${x.hint}</span></span></a>`)}
      </div>
    </div>`
      : '';
  // одна очередь стоит рядом с разделами, иначе разделы идут отдельной строкой
  const sideBySide = queues.length === 1 && sections.length > 1;
  return {
    title: 'Рабочее место',
    body: html`<div class="between"><h1>Рабочее место</h1><span class="muted">${session.user.roleName}, ${session.user.login}</span></div>
${!metrics.length && !queues.length && !admin ? html`<div class="alert alert--info">Для вашей роли пока нет доступных разделов.</div>` : ''}
${
  metrics.length
    ? html`<section class="metrics metrics--n${Math.min(metrics.length + 1, 4)}">
  <div class="metric metric--date"><img class="metric__icon" src="/img/3d/calendar.webp" alt="" width="56" height="56"><span class="metric__value">${dmy(bankDate).slice(0, 5)}</span><span class="metric__label">Банковская дата, ${dmy(bankDate).slice(6)} г.</span></div>
  ${metrics.map((m) => html`<a class="metric${m.hot ? ' metric--hot' : ''}" href="${m.href}">${m.icon ? html`<img class="metric__icon" src="/img/3d/${m.icon}.webp" alt="" width="56" height="56">` : ''}<span class="metric__value">${m.value}</span><span class="metric__label">${m.label}</span></a>`)}
</section>`
    : ''
}
${
  queues.length
    ? html`<section class="${queues.length > 1 || sideBySide ? 'split split--even' : 'stack'}">
  ${queues.map(
    (q) => html`<div class="tile">
      <div class="between"><h2>${q.title}</h2><a class="link" href="${q.href}">Все</a></div>
      ${q.items.length ? '' : emptyState('check', q.empty)}
      ${q.items.map((i) => html`<a class="op" href="${i.href}"><div><div class="op__title">${i.title}</div><div class="op__meta">${i.meta}</div></div><span class="link">Открыть</span></a>`)}
    </div>`
  )}
  ${sideBySide ? sectionsTile : ''}
</section>`
    : ''
}
${
  admin
    ? html`<section class="split split--even">
  ${
    admin.events.length
      ? html`<div class="tile">
    <div class="between"><h2>Последние события</h2><a class="link" href="/admin/audit">Журнал</a></div>
    ${admin.events.map((e) => html`<div class="op"><div><div class="op__title">${actionLabel(e.action)}</div><div class="op__meta">${e.login || 'система'}, ${dateTime(e.at)}</div></div>${e.result === 'success' ? html`<span class="tag tag--good">успех</span>` : html`<span class="tag tag--bad">отказ</span>`}</div>`)}
  </div>`
      : ''
  }
  <div class="tile">
    <h2 class="mb10">Состояние системы</h2>
    ${
      admin.showTrial
        ? html`<div class="op"><div class="op__title">Двойная запись</div><span class="tag ${admin.balanced ? 'tag--good' : 'tag--bad'}">${admin.balanced ? 'сходится' : 'есть расхождение'}</span></div>
    <div class="op"><div><div class="op__title">Сверка по валютам</div><div class="op__meta">Сумма остатков каждой валюты равна нулю</div></div><span class="cur-checks">${admin.currencies.map((c) => html`<span class="tag ${c.ok ? 'tag--good' : 'tag--bad'}">${c.currency}</span>`)}</span></div>
    <div class="op"><div><div class="op__title">Клиринг</div><div class="op__meta">Уйдут пакетом при закрытии дня</div></div><b>${admin.clearingQueue} в очереди</b></div>
    <div class="op"><div><div class="op__title">Банковская дата</div><div class="op__meta">Сдвигается закрытием дня</div></div><b>${dmy(bankDate)}</b></div>`
        : ''
    }
    ${admin.showBackup ? html`<div class="op"><div class="op__title">Последняя резервная копия</div><b class="${admin.lastBackup ? '' : 'text-bad'}">${admin.lastBackup || 'ещё не создавалась'}</b></div>` : ''}
    <div class="actions mt10">${admin.showTrial ? html`<a class="btn btn--ghost btn--small" href="/admin/eod">Операционный день</a>` : ''}${admin.showBackup ? html`<a class="btn btn--ghost btn--small" href="/admin/backups">Копии</a>` : ''}</div>
  </div>
</section>
${admin.liquidity ? liquidityTile(admin.liquidity) : ''}`
    : ''
}
${sideBySide ? '' : sectionsTile}`
  };
}

/** Деньги банка: корсчёт, касса и открытая валютная позиция с долей использованного лимита. */
function liquidityTile(rows) {
  const amount = (v, cur) =>
    html`<span class="${v < 0 ? 'text-bad' : ''}">${formatAmount(v)}</span> <small class="muted2">${cur}</small>`;
  return html`<section class="tile">
  <div class="between"><h2>Деньги банка</h2><a class="link" href="/admin/reports">Отчёты</a></div>
  <p class="muted small m0 mt8">Корсчёт и касса не могут уйти в минус: операцию, на которую у банка нет денег, система отклоняет. Открытая валютная позиция - разница между купленной и проданной клиентам валютой, её ограничивает лимит.</p>
  <div class="scroll-x"><table class="table table--num liq">
    <thead><tr><th>Валюта</th><th></th><th>Корсчёт</th><th>Касса</th><th>Валютная позиция</th><th>Лимит</th></tr></thead>
    <tbody>${rows.map(
      (r) => html`<tr>
      <td>${flag(r.currency, 24, { round: true })}</td><td><b>${r.currency}</b></td>
      <td>${amount(r.correspondent, r.currency)}</td>
      <td>${amount(r.cash, r.currency)}</td>
      <td>${r.position === null ? html`<span class="muted2">национальная валюта</span>` : html`${r.position > 0 ? '+' : ''}${formatAmount(r.position)} <small class="muted2">${r.position >= 0 ? 'куплено' : 'продано'}</small>`}</td>
      <td>${r.positionUsed === null ? '' : html`<span class="liq__use"><span class="liq__bar"><span class="liq__fill ${r.positionUsed >= 90 ? 'liq__fill--bad' : ''}" data-progress="${Math.min(r.positionUsed, 100)}"></span></span>${r.positionUsed}%</span>`}</td>
    </tr>`
    )}</tbody>
  </table></div>
</section>`;
}
