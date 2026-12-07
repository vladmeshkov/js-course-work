import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { confirmPage } from '../xfer-ui.js';

/** Подтверждение перевода в другой банк. */
export default async function page({ params, navigate, refreshSession }) {
  const { transfer, code, demoCode } = await api.get(`/transfers/interbank/${params.id}/confirm`);
  // перевод уже не ждёт кода: возвращаем к списку переводов
  if (transfer.status !== 'pending_otp') return { redirect: '/transfers/interbank' };
  return confirmPage(
    {
      amount: transfer.amount,
      currency: 'BYN',
      details: html`Получатель: ${transfer.counterparty_name}, ${transfer.bank_name}<br>Счёт: ${formatIban(transfer.counterparty_iban)}<br>Комиссия: ${formatAmount(transfer.fee)} BYN`,
      code,
      demoCode,
      base: `/transfers/interbank/${params.id}`,
      statusUrl: `/transfers/interbank/${params.id}/confirm`,
      done: () => '/transfers/interbank',
      cancelled: '/transfers/interbank'
    },
    { navigate, refreshSession }
  );
}
