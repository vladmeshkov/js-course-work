import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { confirmPage } from '../xfer-ui.js';

/** Подтверждение перевода клиенту банка или между своими счетами. */
export default async function page({ params, navigate, refreshSession }) {
  const { intent, from, to, code, demoCode } = await api.get(`/transfers/${params.id}/confirm`);
  // перевод уже обработан: показывать код нечего, открываем счёт
  if (intent.status !== 'new') return { redirect: `/accounts/${intent.fromAccountId}` };
  return confirmPage(
    {
      amount: intent.amount,
      currency: from.currency,
      details: html`Со счёта: ${formatIban(from.iban)}<br>На счёт: ${formatIban(to.iban)}${intent.fee > 0 ? html`<br>Комиссия: ${formatAmount(intent.fee)} ${from.currency}` : ''}`,
      code,
      demoCode,
      base: `/transfers/${params.id}`,
      statusUrl: `/transfers/${params.id}/confirm`,
      done: (result) => `/accounts/${result.fromAccountId}`,
      cancelled: '/transfers/new'
    },
    { navigate, refreshSession }
  );
}
