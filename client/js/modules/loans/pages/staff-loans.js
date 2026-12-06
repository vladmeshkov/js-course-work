import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { avatar } from '../../../lib/avatar.js';
import { icon } from '../../../lib/icons.js';
import { formatAmount, percent, waiting, dateTime } from '../../../lib/format.js';
import { riskBadge, ageText } from '../staff-ui.js';

const DECIDED = {
  approved: ['одобрена', 'tag--good'],
  signed: ['договор подписан', 'tag--good'],
  rejected: ['отказ', 'tag--bad']
};

/** Строка заявки: заёмщик, сумма и срок, риск и нагрузка, сколько ждёт или чем закончилась. */
function row(a, decided) {
  const name = `${a.last_name} ${a.first_name}`;
  const [stText, stTone] = DECIDED[a.status] ?? ['', ''];
  return html`<a class="lq-row" href="/staff/loans/${a.id}">
  ${avatar({ login: `c${a.client_id}`, lastName: a.last_name, firstName: a.first_name })}
  <span class="lq-row__who"><b>${name}</b><small>№ ${a.id} · ${a.product_name} · ${ageText(a.birth_date)}</small></span>
  <span class="lq-row__sum"><b>${formatAmount(a.amount)} <small>BYN</small></b><small>${a.term_months} мес., ${percent(a.rate_percent)}%</small></span>
  <span class="lq-row__risk">${riskBadge(a)}<span class="lq-dti" title="Долговая нагрузка"><span class="lq-dti__bar"><span class="lq-dti__fill${a.dti_percent > 35 ? ' lq-dti__fill--hi' : ''}" data-progress="${Math.min(100, Math.round(a.dti_percent * 2.5))}"></span></span>нагрузка ${percent(a.dti_percent)}%</span></span>
  ${
    decided
      ? html`<span class="lq-row__wait"><span class="tag ${stTone}">${stText}</span><small>${a.decided_login ? `${a.decided_login}, ` : 'автоматически, '}${dateTime(a.decided_at ?? a.created_at)}</small></span>`
      : html`<span class="lq-row__wait"><b>${waiting(a.created_at)}</b><small>в очереди</small></span>`
  }
  <span class="lq-row__go">${icon('chevron', 20)}</span>
</a>`;
}

/** Очередь кредитного специалиста: заявки на рассмотрении и последние решения. */
export default async function page() {
  const { applications, decided } = await api.get('/staff/loans');
  const total = applications.reduce((t, a) => t + a.amount, 0);
  const oldest = applications[0];
  const withPd = applications.filter((a) => a.pd_percent !== null && a.pd_percent !== undefined);
  const avgPd = withPd.length ? withPd.reduce((t, a) => t + Number(a.pd_percent), 0) / withPd.length : null;
  const approved = decided.filter((a) => a.status !== 'rejected').length;
  return {
    title: 'Заявки на кредит',
    body: html`<h1>Заявки на кредит</h1>
<section class="lq-stats">
  <div class="lq-stat lq-stat--accent"><b>${applications.length}</b><span>ждут решения</span></div>
  <div class="lq-stat"><b>${formatAmount(total).replace(/,00$/, '')} <small>BYN</small></b><span>сумма в очереди</span></div>
  <div class="lq-stat"><b>${oldest ? waiting(oldest.created_at) : '–'}</b><span>ждёт самая давняя</span></div>
  <div class="lq-stat"><b>${avgPd === null ? '–' : `${percent(Math.round(avgPd * 100) / 100)}%`}</b><span>средняя вероятность дефолта</span></div>
</section>
<section class="tile lq">
  <div class="lq__head">
    <div class="chips" role="tablist" aria-label="Заявки">
      <button class="chip" type="button" role="tab" aria-selected="true" data-lq-tab="queue">На рассмотрении <span class="chip__n">${applications.length}</span></button>
      <button class="chip" type="button" role="tab" aria-selected="false" data-lq-tab="done">Решённые <span class="chip__n">${decided.length}</span></button>
    </div>
    <span class="muted small" data-lq-note="queue">Сначала самые давние</span>
    <span class="muted small" data-lq-note="done" hidden>Последние ${decided.length}, одобрено ${approved}</span>
  </div>
  <div class="lq-list" data-lq-panel="queue">
    ${applications.length ? applications.map((a) => row(a, false)) : emptyState('check', 'Заявок на рассмотрении нет. Все решения приняты.')}
  </div>
  <div class="lq-list" data-lq-panel="done" hidden>
    ${decided.length ? decided.map((a) => row(a, true)) : emptyState('check', 'Решений пока нет.')}
  </div>
</section>`,
    mount(root) {
      const tabs = root.querySelectorAll('[data-lq-tab]');
      tabs.forEach((tab) =>
        tab.addEventListener('click', () => {
          const key = tab.dataset.lqTab;
          tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
          root.querySelectorAll('[data-lq-panel], [data-lq-note]').forEach((el) => {
            el.hidden = (el.dataset.lqPanel ?? el.dataset.lqNote) !== key;
          });
        })
      );
    }
  };
}
