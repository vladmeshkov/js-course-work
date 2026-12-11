import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindPrint } from '../../../lib/ui.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';

/** Квитанция об оплате - печать и PDF. */
export default async function page({ params }) {
  const [{ receipt: r }, v] = await Promise.all([
    api.get(`/payments/${params.id}/receipt`),
    view(import.meta.url, 'payment-receipt.html')
  ]);
  return {
    title: `Квитанция № ${r.id}`,
    body: v.render({
      heading: `Квитанция об оплате № ${r.id} от ${dmy(r.bank_date)}`,
      total: formatAmount(r.amount + r.fee),
      provider: r.provider_name,
      category: r.category_name,
      requisiteLabel: r.requisite_label,
      requisite: r.requisite,
      iban: formatIban(r.iban),
      amount: `${formatAmount(r.amount)} BYN`,
      fee: `${formatAmount(r.fee)} BYN`,
      pdf: `/api/payments/${r.id}/receipt.pdf`
    }),
    mount(root) {
      bindPrint(root);
    }
  };
}
