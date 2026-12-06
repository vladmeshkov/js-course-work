import { html } from '../../../lib/html.js';
import { api, ApiError } from '../../../lib/api.js';
import { bindForm, crumbs, errorSlot, flash, formError, showAlert } from '../../../lib/ui.js';
import { formatAmount } from '../../../lib/format.js';
import { accountOptions } from '../../payments/payments-ui.js';
import { xferHead } from '../xfer-ui.js';

const STATUS_NAMES = {
  pending_otp: 'ждёт подтверждения',
  review: 'на проверке в банке',
  queued: 'в очереди клиринга',
  sent: 'отправлен',
  rejected: 'отклонён',
  cancelled: 'отменён'
};

export default async function page({ navigate, refreshSession }) {
  const { accounts, banks, history } = await api.get('/transfers/interbank');
  return {
    title: 'Перевод в другой банк',
    body: html`${crumbs([['Главная', '/cabinet'], ['Платежи и переводы', '/payments'], 'В другой банк'])}
${xferHead('interbank', 'Перевод в другой банк', ['На счёт в любом банке Беларуси', 'Комиссия 0,5%, от 0,50 BYN', 'Подтверждение кодом'])}
<section class="tile xfer">
<form class="xfer__form" id="interbank-form" novalidate>
  ${formError()}
  <div class="xfer__pair">
    <div class="xfer__side">
      <div><h2 class="xfer__h heading-plain"><span class="xfer__n">1</span>Со счёта</h2><div class="muted2">ТалерБанк, только BYN</div></div>
      <div class="xfer__box">
        <label for="fromAccountId">Счёт списания</label>
        <select id="fromAccountId" name="fromAccountId">${accountOptions(accounts, null)}</select>
      </div>
      ${errorSlot('fromAccountId')}
    </div>
    <div class="xfer__side">
      <div><h2 class="xfer__h heading-plain"><span class="xfer__n">2</span>Получатель</h2><div class="muted2">Банк определяется по номеру счёта</div></div>
      <div class="xfer__box">
        <label for="name">Имя или название</label>
        <input id="name" name="name" autocomplete="off" placeholder="Иванов Иван Иванович">
      </div>
      ${errorSlot('name')}
      <div class="xfer__box">
        <label for="iban">Номер счёта (IBAN)</label>
        <input id="iban" name="iban" autocomplete="off" placeholder="BY00 DRZH 2400 0000 0000 0000 0001">
      </div>
      ${errorSlot('iban')}
    </div>
  </div>
  <div class="xfer__row">
    <div class="xfer__box xfer__box--sum">
      <label for="amount">Сумма</label>
      <input id="amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="0,00">
    </div>
    <div class="xfer__box xfer__box--cur"><div class="xfer__curlabel">Валюта</div><div class="xfer__curval">BYN</div></div>
    <div class="xfer__box xfer__box--comment">
      <label for="purpose">Назначение платежа</label>
      <input id="purpose" name="purpose" maxlength="140">
    </div>
  </div>
  ${errorSlot('amount')}
  <div class="xfer__foot">
    <p class="xfer__note">Банки-участники клиринга: ${banks
      .filter((b) => b.active)
      .map((b) => `${b.name} (${b.code})`)
      .join(', ')}. Платёж уходит в банк получателя при закрытии операционного дня, до этого его можно отменить.</p>
    <button class="btn btn--lg xfer__go" type="submit">Продолжить</button>
  </div>
</form>
</section>
<section class="tile">
  <h2 class="mb10">Мои переводы в другие банки</h2>
  ${history.length ? '' : html`<p class="muted m0">Переводов пока нет.</p>`}
  ${history.map(
    (t) => html`<div class="account">
      <div><div class="account__title">${t.counterparty_name}, ${t.bank_name}</div><div class="account__iban">${STATUS_NAMES[t.status]}${t.reject_reason ? ': ' + t.reject_reason : ''}</div></div>
      <div class="actions"><div class="amount">${formatAmount(t.amount)} <small>BYN</small></div>
        ${['queued', 'pending_otp'].includes(t.status) ? html`<button class="link-button text-bad" type="button" data-cancel="${t.id}">Отменить</button>` : ''}</div>
    </div>`
  )}
</section>`,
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
