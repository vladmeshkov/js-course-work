import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { avatarOf } from '../../../lib/avatar.js';
import { iconRef } from '../../../lib/icons.js';
import { formatAmount, dmy, percent, waiting, dateTime, decimalComma } from '../../../lib/format.js';
import { riskOf, ageText, dtiHigh } from '../staff-ui.js';

/** Шкала нагрузки идёт до 125 % предела банка, чтобы превышение было видно. */
const DTI_SCALE = 1.25;

const SCHEDULE = { annuity: 'аннуитетный', differentiated: 'дифференцированный' };
const STATUS = {
  manual_review: ['на рассмотрении', 'tag--accent'],
  approved: ['одобрена, ждёт подписи клиента', 'tag--good'],
  signed: ['договор подписан, кредит выдан', 'tag--good'],
  rejected: ['отказ', 'tag--bad']
};
// Частые причины отказа - специалист добавляет их в комментарий одним нажатием на чип.
const REASONS = [
  'Высокая долговая нагрузка',
  'Недостаточный стаж на текущем месте работы',
  'Доход не позволяет обслуживать кредит',
  'Просроченная задолженность по кредитам банка',
  'Недостоверные сведения в анкете'
];

/**
 * Шкала вероятности дефолта (PD) и отметка заявки на ней.
 * Зелёная зона - автоодобрение, жёлтая - ручное рассмотрение, красная - отказ.
 */
function meterData(a, limits) {
  const pd = Number(a.pd_percent);
  // правый край шкалы с запасом, чтобы и порог, и сама заявка не упирались в край
  const max = Math.max(limits.pdManual * 1.5, pd * 1.1, 10);
  // положение порогов на шкале в процентах
  const pos = (v) => Math.min(100, (v / max) * 100).toFixed(1);
  return {
    label: `Вероятность дефолта ${percent(pd)}% при порогах ${limits.pdApprove}% и ${limits.pdManual}%`,
    low: pos(limits.pdApprove),
    mid: (pos(limits.pdManual) - pos(limits.pdApprove)).toFixed(1),
    mark: pos(pd),
    approve: `автоодобрение до ${limits.pdApprove}%`,
    manual: `ручное рассмотрение до ${limits.pdManual}%`
  };
}

// Как признак влияет на риск - плюс повышает (красный), минус снижает (зелёный), ноль не влияет.
const SIDE = {
  up: 'text-bad',
  down: 'text-good',
  zero: 'muted2'
};

/** Куда тянет признак - в сторону риска или от него. */
function sideOf(points) {
  if (points > 0) return 'up';
  if (points < 0) return 'down';
  return 'zero';
}

const signed = (points) => `${points > 0 ? '+' : ''}${decimalComma(points)}`;

/** Вклад каждого признака в риск. Полоска влево снижает его, вправо повышает, длина считается относительно самого сильного. */
function factorRows(notes) {
  const strongest = Math.max(0.1, ...notes.map((n) => Math.abs(n.points)));
  return notes.map((n) => {
    const side = sideOf(n.points);
    return {
      factor: n.factor,
      text: n.text,
      width: ((Math.abs(n.points) / strongest) * 100).toFixed(0),
      up: side === 'up',
      down: side === 'down',
      ptsCls: `factor__pts ${SIDE[side]}`,
      pts: signed(n.points)
    };
  });
}

/** Кредитная история клиента в нашем банке - прежние заявки, кредиты, долг и просрочки. */
function historyData(h) {
  const apps = h.applications;
  const total = Object.values(apps).reduce((sum, n) => sum + n, 0);
  const approved = (apps.approved ?? 0) + (apps.signed ?? 0);
  const rows = [
    ['Прежние заявки', total ? `${total}: одобрено ${approved}, отказов ${apps.rejected ?? 0}` : 'нет'],
    ['Кредиты в банке', h.loans.total ? `действующих ${h.loans.active}, погашено ${h.loans.closed}` : 'нет'],
    ['Текущий долг', h.loans.debt ? `${formatAmount(h.loans.debt)} BYN` : 'нет'],
    ['Просрочено сейчас', h.overdueNow ? `${h.overdueNow} платеж.` : 'нет'],
    ['Платежи с опозданием', h.paidLate ? `${h.paidLate}` : 'не было']
  ];

  let tag = { cls: 'tag', text: 'новый заёмщик' };
  if (h.overdueNow > 0) tag = { cls: 'tag tag--bad', text: 'есть просрочка' };
  else if (h.loans.total) tag = { cls: 'tag tag--good', text: 'без просрочек' };

  return { cls: tag.cls, tag: tag.text, rows: rows.map(([name, value]) => ({ name, value })) };
}

/** Долговая нагрузка (DTI) - какая доля дохода уйдёт на платежи. */
function dtiData(dti, maxDti) {
  return {
    over: dti > maxDti,
    text: `${percent(dti)}%`,
    high: dtiHigh(dti, maxDti),
    bar: Math.min(100, Math.round((dti / (maxDti * DTI_SCALE)) * 100)),
    limitAt: (100 / DTI_SCALE).toFixed(1),
    limit: `предел ${maxDti}%`
  };
}

/** Плашка с уже принятым решением (если заявку рассмотрели раньше). */
function decisionData(a) {
  const rejected = a.status === 'rejected';
  return {
    cls: `tile lr-done lr-done--${rejected ? 'bad' : 'good'}`,
    icon: iconRef(rejected ? 'lock' : 'check'),
    title: rejected ? 'Отказ' : 'Одобрено',
    text: a.decided_at ? `Решение принято ${dateTime(a.decided_at)}` : 'Решение принято автоматически',
    comment: a.decision_comment ? `«${a.decision_comment}»` : ''
  };
}

/** Анкета заёмщика, оценка риска и решение кредитного специалиста. */
export default async function page({ params, navigate }) {
  const [{ application: a, history, limits }, v] = await Promise.all([
    api.get(`/staff/loans/${params.id}`),
    view(import.meta.url, 'staff-loan-review.html')
  ]);
  const [stText, stTone] = STATUS[a.status] ?? [a.status, ''];
  const open = a.status === 'manual_review';
  const dti = Number(a.dti_percent);
  // Сколько у клиента останется в месяц после всех платежей, включая новый.
  const left = a.income - a.obligations - a.first_payment;
  // Заявку оценивала регрессионная модель или балльная карта. У модели первая строка пояснений - сама PD.
  const regression = Boolean(a.model_version);
  const notes = regression ? a.scoring_notes.slice(1) : a.scoring_notes;
  const risk = riskOf(a, limits);
  return {
    title: `Заявка № ${a.id}`,
    body: v.render({
      no: `№ ${a.id}`,
      avatar: avatarOf({ login: `c${a.client_id}`, lastName: a.last_name, firstName: a.first_name, size: 'xl' }),
      fullName: [a.last_name, a.first_name, a.patronymic].filter(Boolean).join(' '),
      age: `${ageText(a.birth_date)}, ${dmy(a.birth_date)}`,
      created: `заявка № ${a.id} от ${dateTime(a.created_at)}`,
      open,
      waiting: `ждёт ${waiting(a.created_at)}`,
      statusCls: `tag ${stTone}`,
      statusText: stText,
      product: a.product_name,
      amount: formatAmount(a.amount),
      term: a.term_months,
      rate: `${percent(a.rate_percent)}%`,
      firstPayment: formatAmount(a.first_payment),
      method: regression ? `регрессионная модель, версия ${a.model_version}` : 'балльная карта',
      regression,
      risk,
      valueCls: `meter__value risk-text--${risk.level}`,
      riskValue: regression ? `${percent(Number(a.pd_percent))}%` : `${a.score} из 100`,
      meter: regression ? meterData(a, limits) : null,
      factors: regression
        ? factorRows(notes)
        : notes.map((n) => ({ factor: n.factor, text: n.text, pts: decimalComma(n.points) })),
      dti: dtiData(dti, limits.maxDti),
      income: `${formatAmount(a.income)} BYN`,
      obligations: `${formatAmount(a.obligations)} BYN`,
      newPayment: `${formatAmount(a.first_payment)} BYN`,
      leftNeg: left < 0,
      left: `${formatAmount(left)} BYN`,
      experience: `${a.experience_months} мес.`,
      dependents: a.dependents,
      schedule: SCHEDULE[a.schedule_type] ?? a.schedule_type,
      // сумма кредита к годовому доходу, с одним знаком после запятой
      toIncome: `${percent(Math.round((a.amount / (a.income * 12)) * 1000) / 10)}%`,
      history: historyData(history),
      reasons: REASONS,
      done: decisionData(a)
    }),
    mount(root) {
      // Ширину зон шкалы и место отметок берём из data-атрибутов - писать style= в разметке нельзя (CSP).
      root.querySelectorAll('[data-w]').forEach((el) => el.style.setProperty('flex-basis', `${el.dataset.w}%`));
      root.querySelectorAll('[data-left]').forEach((el) => el.style.setProperty('left', `${el.dataset.left}%`));
      const form = root.querySelector('#decision-form');
      if (!form) return;
      const comment = form.querySelector('#comment');
      form.querySelectorAll('[data-reason]').forEach((b) =>
        b.addEventListener('click', () => {
          // Первое нажатие дописывает причину в комментарий, второе убирает её оттуда.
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
      // Запоминаем, какую кнопку нажали («Одобрить» или «Отказать») - click приходит раньше submit.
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
