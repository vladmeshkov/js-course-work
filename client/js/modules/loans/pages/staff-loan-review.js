import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash, crumbs } from '../../../lib/ui.js';
import { avatar } from '../../../lib/avatar.js';
import { icon } from '../../../lib/icons.js';
import { formatAmount, dmy, percent, waiting, dateTime } from '../../../lib/format.js';
import { riskOf, ageText } from '../staff-ui.js';

const SCHEDULE = { annuity: 'аннуитетный', differentiated: 'дифференцированный' };
const STATUS = {
  manual_review: ['на рассмотрении', 'tag--accent'],
  approved: ['одобрена, ждёт подписи клиента', 'tag--good'],
  signed: ['договор подписан, кредит выдан', 'tag--good'],
  rejected: ['отказ', 'tag--bad']
};
/** Частые причины отказа: подставляются в комментарий одним нажатием. */
const REASONS = [
  'Высокая долговая нагрузка',
  'Недостаточный стаж на текущем месте работы',
  'Доход не позволяет обслуживать кредит',
  'Просроченная задолженность по кредитам банка',
  'Недостоверные сведения в анкете'
];

/** Шкала вероятности дефолта: зоны автоодобрения, ручного рассмотрения и отказа, отметка заявки. */
function riskMeter(a, limits) {
  const pd = Number(a.pd_percent);
  const max = Math.max(limits.pdManual * 1.5, pd * 1.1, 10);
  const pos = (v) => Math.min(100, (v / max) * 100).toFixed(1);
  const r = riskOf(a, limits);
  return html`<div class="meter">
  <div class="meter__top"><span class="meter__value risk-text--${r.level}">${percent(pd)}%</span><span class="risk risk--${r.level}"><i aria-hidden="true"></i>${r.label}</span></div>
  <div class="meter__scale" role="img" aria-label="Вероятность дефолта ${percent(pd)}% при порогах ${limits.pdApprove}% и ${limits.pdManual}%">
    <span class="meter__zone meter__zone--low" data-w="${pos(limits.pdApprove)}"></span>
    <span class="meter__zone meter__zone--mid" data-w="${(pos(limits.pdManual) - pos(limits.pdApprove)).toFixed(1)}"></span>
    <span class="meter__zone meter__zone--high"></span>
    <span class="meter__mark" data-left="${pos(pd)}"></span>
  </div>
  <div class="meter__legend"><span>автоодобрение до ${limits.pdApprove}%</span><span>ручное рассмотрение до ${limits.pdManual}%</span><span>отказ</span></div>
</div>`;
}

/** Вклад признаков в вероятность дефолта: полоса влево (снижает риск) или вправо (повышает). */
function factors(notes) {
  const maxAbs = Math.max(0.1, ...notes.map((n) => Math.abs(n.points)));
  return html`<div class="factors">
  ${notes.map((n) => {
    const w = ((Math.abs(n.points) / maxAbs) * 100).toFixed(0);
    const side = n.points > 0 ? 'up' : n.points < 0 ? 'down' : 'zero';
    return html`<div class="factor">
      <span class="factor__name"><b>${n.factor}</b><small>${n.text}</small></span>
      <span class="factor__bar"><span class="factor__half">${side === 'down' ? html`<span class="factor__fill factor__fill--down" data-progress="${w}"></span>` : ''}</span><span class="factor__half">${side === 'up' ? html`<span class="factor__fill factor__fill--up" data-progress="${w}"></span>` : ''}</span></span>
      <b class="factor__pts ${side === 'up' ? 'text-bad' : side === 'down' ? 'text-good' : 'muted2'}">${n.points > 0 ? '+' : ''}${String(n.points).replace('.', ',')}</b>
    </div>`;
  })}
  <p class="muted2 small m0">Процентные пункты: насколько признак меняет вероятность дефолта относительно среднего заёмщика. Зелёный снижает риск, красный повышает.</p>
</div>`;
}

/** Кредитная история клиента в банке. */
function historyTile(h) {
  const apps = h.applications;
  const prev = Object.values(apps).reduce((t, n) => t + n, 0);
  const rows = [
    [
      'Прежние заявки',
      prev ? `${prev}: одобрено ${(apps.approved ?? 0) + (apps.signed ?? 0)}, отказов ${apps.rejected ?? 0}` : 'нет'
    ],
    ['Кредиты в банке', h.loans.total ? `действующих ${h.loans.active}, погашено ${h.loans.closed}` : 'нет'],
    ['Текущий долг', h.loans.debt ? `${formatAmount(h.loans.debt)} BYN` : 'нет'],
    ['Просрочено сейчас', h.overdueNow ? `${h.overdueNow} платеж.` : 'нет'],
    ['Платежи с опозданием', h.paidLate ? `${h.paidLate}` : 'не было']
  ];
  const bad = h.overdueNow > 0;
  return html`<section class="tile">
  <div class="between"><h2>История в банке</h2><span class="tag ${bad ? 'tag--bad' : h.loans.total ? 'tag--good' : ''}">${bad ? 'есть просрочка' : h.loans.total ? 'без просрочек' : 'новый заёмщик'}</span></div>
  <dl class="lr-facts lr-facts--one">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
</section>`;
}

/** Анкета заёмщика, оценка риска и решение кредитного специалиста. */
export default async function page({ params, navigate }) {
  const { application: a, history, limits } = await api.get(`/staff/loans/${params.id}`);
  const fullName = [a.last_name, a.first_name, a.patronymic].filter(Boolean).join(' ');
  const [stText, stTone] = STATUS[a.status] ?? [a.status, ''];
  const open = a.status === 'manual_review';
  const dti = Number(a.dti_percent);
  const left = a.income - a.obligations - a.first_payment;
  const regression = Boolean(a.model_version);
  const notes = regression ? a.scoring_notes.slice(1) : a.scoring_notes;
  return {
    title: `Заявка № ${a.id}`,
    body: html`${crumbs([['Рабочее место', '/workplace'], ['Заявки на кредит', '/staff/loans'], `№ ${a.id}`])}
<section class="panel lr-hero">
  <div class="lr-hero__who">
    ${avatar({ login: `c${a.client_id}`, lastName: a.last_name, firstName: a.first_name, size: 'xl' })}
    <div>
      <h1 class="lr-hero__name">${fullName}</h1>
      <div class="lr-hero__meta">
        <span>${icon('user', 16)}${ageText(a.birth_date)}, ${dmy(a.birth_date)}</span>
        <span>${icon('receipt', 16)}заявка № ${a.id} от ${dateTime(a.created_at)}</span>
        ${open ? html`<span>${icon('lock', 16)}ждёт ${waiting(a.created_at)}</span>` : ''}
      </div>
      <span class="tag ${stTone}">${stText}</span>
    </div>
  </div>
  <div class="lr-hero__sum">
    <small>${a.product_name}</small>
    <b>${formatAmount(a.amount)} <span>BYN</span></b>
    <div class="lr-hero__terms"><span><b>${a.term_months}</b> мес.</span><span><b>${percent(a.rate_percent)}%</b> годовых</span><span><b>${formatAmount(a.first_payment)}</b> платёж</span></div>
  </div>
</section>
<div class="lr-grid">
  <div class="stack">
    <section class="tile">
      <div class="between"><h2>Оценка риска</h2><span class="muted2 small">${regression ? `регрессионная модель, версия ${a.model_version}` : 'балльная карта'}</span></div>
      ${
        regression
          ? riskMeter(a, limits)
          : html`<div class="meter"><div class="meter__top"><span class="meter__value risk-text--${riskOf(a).level}">${a.score} из 100</span><span class="risk risk--${riskOf(a).level}"><i aria-hidden="true"></i>${riskOf(a).label}</span></div></div>`
      }
      ${regression ? factors(notes) : html`<dl class="lr-facts lr-facts--one">${notes.map((n) => html`<div><dt>${n.factor}<small>${n.text}</small></dt><dd>${String(n.points).replace('.', ',')}</dd></div>`)}</dl>`}
    </section>
    <section class="tile">
      <h2 class="mb10">Доходы и обязательства</h2>
      <div class="dti">
        <div class="dti__top"><span>Долговая нагрузка с новым платежом</span><b class="${dti > limits.maxDti ? 'text-bad' : ''}">${percent(dti)}%</b></div>
        <div class="dti__scale"><span class="dti__fill${dti > limits.maxDti * 0.85 ? ' dti__fill--hi' : ''}" data-progress="${Math.min(100, Math.round((dti / (limits.maxDti * 1.25)) * 100))}"></span><span class="dti__limit" data-left="${(100 / 1.25).toFixed(1)}"><small>предел ${limits.maxDti}%</small></span></div>
      </div>
      <dl class="lr-facts">
        <div><dt>Доход в месяц</dt><dd>${formatAmount(a.income)} BYN</dd></div>
        <div><dt>Платежи по другим кредитам, включая наш банк</dt><dd>${formatAmount(a.obligations)} BYN</dd></div>
        <div><dt>Платёж по новому кредиту</dt><dd>${formatAmount(a.first_payment)} BYN</dd></div>
        <div><dt>Остаётся после платежей</dt><dd class="${left < 0 ? 'text-bad' : ''}">${formatAmount(left)} BYN</dd></div>
        <div><dt>Стаж на текущем месте</dt><dd>${a.experience_months} мес.</dd></div>
        <div><dt>Иждивенцы</dt><dd>${a.dependents}</dd></div>
        <div><dt>График</dt><dd>${SCHEDULE[a.schedule_type] ?? a.schedule_type}</dd></div>
        <div><dt>Сумма к годовому доходу</dt><dd>${percent(Math.round((a.amount / (a.income * 12)) * 1000) / 10)}%</dd></div>
      </dl>
    </section>
  </div>
  <div class="stack lr-side">
    ${historyTile(history)}
    ${
      open
        ? html`<form class="tile form lr-decide" id="decision-form" novalidate>
      <h2>Решение</h2>
      <div class="field"><label for="comment">Комментарий <span class="field__opt">обязателен при отказе</span></label><textarea id="comment" name="comment" rows="3" placeholder="Причина отказа или условия одобрения"></textarea>${errorSlot('comment')}</div>
      <div class="reasons" aria-label="Частые причины отказа">${REASONS.map((r) => html`<button class="chip chip--btn" type="button" data-reason="${r}">${r}</button>`)}</div>
      ${formError()}
      <div class="actions actions--tight"><button class="btn btn--good" type="submit" data-decision="approve">Одобрить</button><button class="btn btn--bad" type="submit" data-decision="reject">Отказать</button></div>
      <p class="muted2 small m0">Клиент получит уведомление. После одобрения он подписывает договор кодом, и деньги поступают на его счёт.</p>
    </form>`
        : html`<section class="tile lr-done lr-done--${a.status === 'rejected' ? 'bad' : 'good'}">
      <span class="lr-done__ico">${icon(a.status === 'rejected' ? 'lock' : 'check', 26)}</span>
      <div><h2>${a.status === 'rejected' ? 'Отказ' : 'Одобрено'}</h2>
      <p class="m0 muted">${a.decided_at ? `Решение принято ${dateTime(a.decided_at)}` : 'Решение принято автоматически'}${a.decision_comment ? html`<br>«${a.decision_comment}»` : ''}</p></div>
    </section>`
    }
  </div>
</div>`,
    mount(root) {
      // ширина зон шкалы и положение отметок задаются из data-атрибутов (без style= в разметке)
      root.querySelectorAll('[data-w]').forEach((el) => el.style.setProperty('flex-basis', `${el.dataset.w}%`));
      root.querySelectorAll('[data-left]').forEach((el) => el.style.setProperty('left', `${el.dataset.left}%`));
      const form = root.querySelector('#decision-form');
      if (!form) return;
      const comment = form.querySelector('#comment');
      form.querySelectorAll('[data-reason]').forEach((b) =>
        b.addEventListener('click', () => {
          // повторное нажатие убирает причину из комментария
          const text = b.dataset.reason;
          const parts = comment.value
            .split(/\.\s*/)
            .map((x) => x.trim())
            .filter(Boolean);
          const has = parts.includes(text);
          comment.value = (has ? parts.filter((x) => x !== text) : [...parts, text]).join('. ');
          b.setAttribute('aria-pressed', String(!has));
          comment.focus();
        })
      );
      // какая из двух кнопок нажата: значение решения берётся из неё (click срабатывает раньше submit)
      let decision = '';
      form.querySelectorAll('[data-decision]').forEach((b) =>
        b.addEventListener('click', () => {
          decision = b.dataset.decision;
        })
      );
      bindForm(form, async (data) => {
        const result = await api.post(`/staff/loans/${a.id}`, { ...data, decision });
        flash('success', result.decision === 'approve' ? `Заявка № ${a.id} одобрена` : `По заявке № ${a.id} отказано`);
        await navigate('/staff/loans');
      });
    }
  };
}
