import { api, ApiError } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash, showAlert } from '../../../lib/ui.js';
import { formatAmount } from '../../../lib/format.js';
import { accountOptions } from '../../../lib/account-ui.js';
import { headData, loadXfer } from '../xfer-ui.js';

const STATUS_NAMES = {
  pending_otp: 'ждёт подтверждения',
  review: 'на проверке в банке',
  queued: 'в очереди клиринга',
  sent: 'отправлен',
  rejected: 'отклонён',
  cancelled: 'отменён'
};

/** Перевод в другой банк через клиринг и история таких переводов с отменой до отправки. */
export default async function page({ navigate, refreshSession }) {
  const [{ accounts, banks, history }, v, xv] = await Promise.all([
    api.get('/transfers/interbank'),
    view(import.meta.url, 'transfer-interbank.html'),
    loadXfer()
  ]);
  return {
    title: 'Перевод в другой банк',
    body: v.render({
      head: xv.part(
        'head',
        headData('interbank', 'Перевод в другой банк', [
          'На счёт в любом банке Беларуси',
          'Комиссия 0,5%, от 0,50 BYN',
          'Подтверждение кодом'
        ])
      ),
      accounts: accountOptions(accounts, null),
      note: `Банки-участники клиринга: ${banks
        .filter((b) => b.active)
        .map((b) => `${b.name} (${b.code})`)
        .join(', ')}. Платёж уходит в банк получателя при закрытии операционного дня, до этого его можно отменить.`,
      history: history.map((t) => ({
        id: t.id,
        title: `${t.counterparty_name}, ${t.bank_name}`,
        status: `${STATUS_NAMES[t.status]}${t.reject_reason ? ': ' + t.reject_reason : ''}`,
        amount: formatAmount(t.amount),
        cancellable: ['queued', 'pending_otp'].includes(t.status)
      }))
    }),
    mount(root) {
      bindForm(root.querySelector('#interbank-form'), async (data) => {
        const result = await api.post('/transfers/interbank', data);
        await refreshSession();
        if (result.sentTo) flash('info', `Код подтверждения отправлен на почту ${result.sentTo}`);
        return navigate(`/transfers/interbank/${result.id}/confirm`);
      });
      root.querySelectorAll('[data-cancel]').forEach((button) =>
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const result = await api.post(`/transfers/interbank/${button.dataset.cancel}/cancel`);
            await refreshSession();
            flash('info', result.message);
            await navigate('/transfers/interbank', { replace: true });
          } catch (error) {
            if (!(error instanceof ApiError)) throw error;
            button.disabled = false;
            showAlert(root, 'error', error.message);
          }
        })
      );
    }
  };
}
