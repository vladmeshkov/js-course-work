import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { avatarOf } from '../../../lib/avatar.js';
import { iconRef } from '../../../lib/icons.js';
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
function meterData(a, limits) {
  const pd = Number(a.pd_percent);
  const max = Math.max(limits.pdManual * 1.5, pd * 1.1, 10);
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

/** Вклад признаков в вероятность дефолта: полоса влево (снижает риск) или вправо (повышает). */
function factorRows(notes) {
  const maxAbs = Math.max(0.1, ...notes.map((n) => Math.abs(n.points)));
  return notes.map((n) => {
    const side = n.points > 0 ? 'up' : n.points < 0 ? 'down' : 'zero';
    return {
      factor: n.factor,
      text: n.text,
      width: ((Math.abs(n.points) / maxAbs) * 100).toFixed(0),
      up: side === 'up',
      down: side === 'down',
      ptsCls: `factor__pts ${side === 'up' ? 'text-bad' : side === 'down' ? 'text-good' : 'muted2'}`,
      pts: `${n.points > 0 ? '+' : ''}${String(n.points).replace('.', ',')}`
    };
  });
}

/** Кредитная история клиента в банке. */
function historyData(h) {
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
  return {
    cls: `tag ${bad ? 'tag--bad' : h.loans.total ? 'tag--good' : ''}`,
    tag: bad ? 'есть просрочка' : h.loans.total ? 'без просрочек' : 'новый заёмщик',
    rows: rows.map(([name, value]) => ({ name, value }))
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
  const left = a.income - a.obligations - a.first_payment;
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
        : notes.map((n) => ({ factor: n.factor, text: n.text, pts: String(n.points).replace('.', ',') })),
      dti: {
        over: dti > limits.maxDti,
        text: `${percent(dti)}%`,
        high: dti > limits.maxDti * 0.85,
        bar: Math.min(100, Math.round((dti / (limits.maxDti * 1.25)) * 100)),
        limitAt: (100 / 1.25).toFixed(1),
        limit: `предел ${limits.maxDti}%`
      },
      income: `${formatAmount(a.income)} BYN`,
      obligations: `${formatAmount(a.obligations)} BYN`,
      newPayment: `${formatAmount(a.first_payment)} BYN`,
      leftNeg: left < 0,
      left: `${formatAmount(left)} BYN`,
      experience: `${a.experience_months} мес.`,
      dependents: a.dependents,
      schedule: SCHEDULE[a.schedule_type] ?? a.schedule_type,
      toIncome: `${percent(Math.round((a.amount / (a.income * 12)) * 1000) / 10)}%`,
      history: historyData(history),
      reasons: REASONS,
      done: {
        cls: `tile lr-done lr-done--${a.status === 'rejected' ? 'bad' : 'good'}`,
        icon: iconRef(a.status === 'rejected' ? 'lock' : 'check'),
        title: a.status === 'rejected' ? 'Отказ' : 'Одобрено',
        text: a.decided_at ? `Решение принято ${dateTime(a.decided_at)}` : 'Решение принято автоматически',
        comment: a.decision_comment ? `«${a.decision_comment}»` : ''
      }
    }),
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
