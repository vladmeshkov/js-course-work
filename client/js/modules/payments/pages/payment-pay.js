import { api, requestKey } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm } from '../../../lib/ui.js';
import { formatAmount, dmy } from '../../../lib/format.js';
import { feeNote } from '../payments-ui.js';
import { accountOptions } from '../../../lib/account-ui.js';

/** Оплата услуги поставщика - реквизит, сумма и счёт. Из шаблона поля приходят заполненными. */
export default async function page({ params, query, navigate, refreshSession }) {
  const [{ provider, icon, form, accounts, history }, v] = await Promise.all([
    api.get(`/payments/pay/${params.providerId}`, { template: query.template }),
    view(import.meta.url, 'payment-pay.html')
  ]);
  return {
    title: provider.name,
    body: v.render({
      name: provider.name,
      category: provider.category_name,
      categoryHref: `/payments/catalog/${provider.category_id}`,
      img: `/img/3d/${icon}.webp`,
      providerId: provider.id,
      requisiteLabel: provider.requisite_label,
      requisiteHint: provider.requisite_hint,
      requisite: form.requisite || '',
      amount: form.amount || '',
      limits: `От ${formatAmount(provider.min_amount)} до ${formatAmount(provider.max_amount)}${Number(provider.fee_percent) > 0 ? feeNote(provider.fee_percent) : ', без комиссии'}`,
      accounts: accountOptions(accounts, form.fromAccountId),
      history: history.map((h) => ({
        href: `/payments/${h.id}/receipt`,
        date: dmy(h.bank_date),
        sum: `${formatAmount(h.amount + h.fee)} BYN`
      }))
    }),
    mount(root) {
      // ключ берётся один раз на открытую форму, чтобы повторная отправка не списала деньги дважды
      const key = requestKey();
      bindForm(root.querySelector('#pay-form'), async (data) => {
        const result = await api.post('/payments/pay', { ...data, key });
        await refreshSession();
        await navigate(`/payments/${result.id}/receipt`);
      });
    }
  };
}
