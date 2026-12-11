import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { flash } from '../../../lib/ui.js';
import { bindChoiceForm } from '../../staff/choice-form.js';

/** Случай антифрода - признаки риска и решение специалиста - провести перевод или отклонить. */
export default async function page({ params, navigate }) {
  const [{ fraudCase: c }, v] = await Promise.all([
    api.get(`/staff/fraud/${params.id}`),
    view(import.meta.url, 'staff-fraud-case.html')
  ]);
  let verdict = 'перевод отклонён';
  if (c.status === 'approved') verdict = c.interbank ? 'перевод принят в клиринг' : 'перевод проведён';
  return {
    title: `Случай № ${c.id}`,
    body: v.render({
      title: `Случай № ${c.id}`,
      kind: c.interbank ? 'В другой банк, получатель ' + c.counterparty_name : 'Клиенту банка',
      login: c.login,
      amount: `${formatAmount(c.amount)} ${c.currency}`,
      from: formatIban(c.from_iban),
      to: formatIban(c.to_iban),
      comment: c.comment || '–',
      score: c.score,
      reasons: c.reasons.map((r) => ({ text: r.text, points: `+${r.points}` })),
      open: c.status === 'open',
      approveText: c.interbank ? 'Одобрить перевод' : 'Провести перевод',
      verdict: `Случай рассмотрен: ${verdict}.`
    }),
    mount(root) {
      bindChoiceForm(root.querySelector('#decision-form'), async (data, decision) => {
        const result = await api.post(`/staff/fraud/${params.id}`, { decision, comment: data.comment });
        flash('success', result.message);
        await navigate('/staff/fraud');
      });
    }
  };
}
