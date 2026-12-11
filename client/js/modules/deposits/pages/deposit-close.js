import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, percent } from '../../../lib/format.js';

/** Досрочное закрытие вклада - расчёт пересчёта процентов и подтверждение. */
export default async function page({ params, navigate }) {
  const [{ quote }, v] = await Promise.all([
    api.get(`/deposits/${params.id}/close`),
    view(import.meta.url, 'deposit-close.html')
  ]);
  const d = quote.deposit;
  return {
    title: 'Досрочное закрытие вклада',
    body: v.render({
      demandRate: percent(d.demand_rate_percent),
      balance: `${formatAmount(d.balance)} ${d.currency}`,
      paid: formatAmount(quote.paidInterest),
      demand: formatAmount(quote.demandInterest),
      adjustment: `${quote.adjustment >= 0 ? '+' : ''}${formatAmount(quote.adjustment)}`,
      payout: formatAmount(quote.payout),
      currency: d.currency,
      backHref: `/deposits/${d.id}`
    }),
    mount(root) {
      bindForm(root.querySelector('#close-form'), async () => {
        await api.post(`/deposits/${d.id}/close`);
        flash('success', 'Вклад закрыт, деньги возвращены на текущий счёт');
        await navigate('/accounts');
      });
    }
  };
}
