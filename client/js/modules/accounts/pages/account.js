import { html } from '../../../lib/html.js';
import { opIcon } from '../../../lib/icons.js';
import { api } from '../../../lib/api.js';
import { bindForm, crumbs, flash } from '../../../lib/ui.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';
import { documentLabel } from '../../../lib/labels.js';

/** Счёт: остаток, действия и последние операции. */
export default async function page({ params, navigate }) {
  const { account, operations } = await api.get(`/accounts/${params.id}`);
  const closable = account.balance === 0 && ['current', 'savings'].includes(account.kind);
  return {
    title: account.title,
    body: html`${crumbs([['Главная', '/cabinet'], ['Счета и карты', '/accounts'], account.title])}
<section class="tile">
  <h1 class="muted2 heading-plain">${account.title}</h1>
  <div class="balance-big">${formatAmount(account.balance)} <small class="muted unit">${account.currency}</small></div>
  ${account.held > 0 ? html`<p class="muted m0">Доступно ${formatAmount(account.balance - account.held)} ${account.currency}: ${formatAmount(account.held)} зарезервировано под операции на проверке или в обработке</p>` : ''}
  <div class="account__iban iban-line">${formatIban(account.iban)}</div>
  <div class="actions">${['current', 'savings'].includes(account.kind) && account.status !== 'closed' ? html`<a class="btn" href="/accounts/topup?to=${account.id}">Пополнить</a>` : ''}<a class="btn btn--ghost" href="/transfers/new?kind=client&from=${account.id}">Перевести</a><a class="btn btn--ghost" href="/accounts/${account.id}/statement">Выписка</a><a class="link" href="/api/accounts/${account.id}/certificate.pdf">Справка об остатке</a>
    ${closable ? html`<form id="close-form" data-confirm="Закрыть счёт? Открыть его снова будет нельзя."><button class="link-button text-bad" type="submit">Закрыть счёт</button></form>` : ''}</div>
</section>
<section class="tile">
  <h2 class="mb10">Операции</h2>
  ${operations.length ? '' : html`<p class="muted m0">Операций пока нет.</p>`}
  ${operations.map(
    (o) => html`<div class="account op-row">
      ${opIcon(o.type, o.description, o.signed > 0)}
      <div>
        <div class="account__title">${o.description || documentLabel(o.type)}</div>
        <div class="account__iban">${dmy(o.bank_date)}</div>
      </div>
      <div class="amount${o.signed > 0 ? ' text-good' : ''}">${o.signed > 0 ? '+' : ''}${formatAmount(o.signed)} <small>${o.currency}</small></div>
    </div>`
  )}
</section>`,
    mount(root) {
      bindForm(root.querySelector('#close-form'), async () => {
        const result = await api.post(`/accounts/${account.id}/close`);
        flash('success', result.message);
        await navigate('/accounts');
      });
    }
  };
}
