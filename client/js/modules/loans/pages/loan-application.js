import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash, showAlert } from '../../../lib/ui.js';
import { formatAmount, percent, decimalComma } from '../../../lib/format.js';

const ALERT_TYPE = { rejected: 'error', manual_review: 'info' };

/** Что сказать клиенту по статусу заявки. */
function statusText(a) {
  if (a.status === 'approved') return 'Кредит одобрен. Подпишите договор, чтобы получить деньги.';
  if (a.status === 'manual_review') return 'Заявка передана кредитному специалисту. Решение появится здесь.';
  if (a.status === 'rejected') return `Отказ${a.decision_comment ? `: ${a.decision_comment}` : ''}.`;
  return 'Договор подписан, кредит выдан.';
}

/** Заявка клиента - решение по скорингу, условия, подписание договора кодом и пояснение балла. */
export default async function page({ params, navigate }) {
  const [{ application: a, demoCode }, v] = await Promise.all([
    api.get(`/loans/applications/${params.id}`),
    view(import.meta.url, 'loan-application.html')
  ]);
  return {
    title: `Заявка № ${a.id}`,
    body: v.render({
      title: `Заявка № ${a.id}`,
      alertCls: `alert alert--${ALERT_TYPE[a.status] ?? 'success'}`,
      status: statusText(a),
      product: a.product_name,
      amount: `${formatAmount(a.amount)} BYN`,
      term: `${a.term_months} мес.`,
      rate: `${percent(a.rate_percent)}% годовых`,
      scheduleType: a.schedule_type === 'annuity' ? 'аннуитетные' : 'дифференцированные',
      firstPayment: `${formatAmount(a.first_payment)} BYN`,
      dti: `${percent(a.dti_percent)}%`,
      score: `${a.score} из 100`,
      approved: a.status === 'approved',
      terms: `Условия на одной странице: сумма ${formatAmount(a.amount)} BYN, ставка ${percent(a.rate_percent)}% годовых, срок ${a.term_months} мес., первый платёж ${formatAmount(a.first_payment)} BYN. Платежи списываются со счёта зачисления в дату платежа. Договор подписывается кодом из письма.`,
      demoCode,
      noDemo: !demoCode,
      notes: a.scoring_notes.map((n) => ({ ...n, points: decimalComma(n.points) }))
    }),
    mount(root) {
      const form = root.querySelector('#sign-form');
      if (!form) return;
      const demoBox = root.querySelector('#demo-box');
      const demoText = root.querySelector('#demo-code');
      const button = root.querySelector('#get-code');

      button.addEventListener('click', async () => {
        button.classList.add('is-loading');
        try {
          const result = await api.post(`/loans/applications/${a.id}/code`);
          if (result.sentTo) {
            demoBox.hidden = true;
            showAlert(root, 'info', `Код подписания отправлен на почту ${result.sentTo}`);
          } else {
            if (result.demoCode) {
              demoText.textContent = result.demoCode;
              demoBox.hidden = false;
            }
            showAlert(root, 'info', 'Код сформирован. В учебной версии он показан на странице');
          }
        } catch (error) {
          showAlert(root, 'error', error.message);
        } finally {
          button.classList.remove('is-loading');
        }
      });

      bindForm(form, async (data) => {
        const result = await api.post(`/loans/applications/${a.id}/sign`, data);
        flash('success', 'Договор подписан, деньги зачислены на счёт');
        await navigate(`/loans/${result.id}`);
      });
    }
  };
}
