import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { avatarOf } from '../../../lib/avatar.js';
import { formatAmount, percent, waiting, dateTime } from '../../../lib/format.js';
import { riskOf, ageText } from '../staff-ui.js';

// Нагрузка в очереди: красная выше 35 %, полоса заполнена при пределе банка 40 %.
const DTI_HIGH = 35;
const DTI_BAR_FULL = 40;

const DECIDED = {
  approved: ['одобрена', 'tag--good'],
  signed: ['договор подписан', 'tag--good'],
  rejected: ['отказ', 'tag--bad']
};

/** Данные строки заявки для шаблона row. */
function rowData(a, decided) {
  const [stText, stTone] = DECIDED[a.status] ?? ['', ''];
  return {
    href: `/staff/loans/${a.id}`,
    avatar: avatarOf({ login: `c${a.client_id}`, lastName: a.last_name, firstName: a.first_name }),
    name: `${a.last_name} ${a.first_name}`,
    meta: `№ ${a.id} · ${a.product_name} · ${ageText(a.birth_date)}`,
    amount: formatAmount(a.amount),
    terms: `${a.term_months} мес., ${percent(a.rate_percent)}%`,
    risk: riskOf(a),
    dtiHigh: a.dti_percent > DTI_HIGH,
    dtiBar: Math.min(100, Math.round((a.dti_percent / DTI_BAR_FULL) * 100)),
    dtiText: `нагрузка ${percent(a.dti_percent)}%`,
    decided,
    tagCls: `tag ${stTone}`,
    statusText: stText,
    decidedText: `${a.decided_login ? `${a.decided_login}, ` : 'автоматически, '}${dateTime(a.decided_at ?? a.created_at)}`,
    waiting: waiting(a.created_at)
  };
}

/** Очередь кредитного специалиста: заявки на рассмотрении и последние решения. */
export default async function page() {
  const [{ applications, decided }, v] = await Promise.all([
    api.get('/staff/loans'),
    view(import.meta.url, 'staff-loans.html')
  ]);
  const total = applications.reduce((t, a) => t + a.amount, 0);
  const oldest = applications[0];
  const withPd = applications.filter((a) => a.pd_percent !== null && a.pd_percent !== undefined);
  const avgPd = withPd.length ? withPd.reduce((t, a) => t + Number(a.pd_percent), 0) / withPd.length : null;
  const approved = decided.filter((a) => a.status !== 'rejected').length;
  return {
    title: 'Заявки на кредит',
    body: v.render({
      count: applications.length,
      total: formatAmount(total).replace(/,00$/, ''),
      oldest: oldest ? waiting(oldest.created_at) : '–',
      avgPd: avgPd === null ? '–' : `${percent(Math.round(avgPd * 100) / 100)}%`,
      decidedCount: decided.length,
      decidedNote: `Последние ${decided.length}, одобрено ${approved}`,
      queue: applications.map((a) => ({ row: v.part('row', rowData(a, false)) })),
      done: decided.map((a) => ({ row: v.part('row', rowData(a, true)) }))
    }),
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
