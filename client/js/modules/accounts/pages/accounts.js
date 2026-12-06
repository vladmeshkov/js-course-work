import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { icon } from '../../../lib/icons.js';
import { crumbs, emptyState } from '../../../lib/ui.js';
import { formatAmount, formatIban } from '../../../lib/format.js';

const KIND_ICON = { current: 'wallet', savings: 'safe', deposit: 'coins', loan: 'percent' };

/** Счета и карты: список счетов клиента со значками и действия. */
export default async function page() {
  const { accounts } = await api.get('/accounts');
  return {
    title: 'Счета и карты',
    body: html`${crumbs([['Главная', '/cabinet'], 'Счета и карты'])}
<h1>Счета и карты</h1>
<section class="tile">
  ${accounts.length ? '' : emptyState('wallet', 'Счетов пока нет. Откройте первый счёт за минуту.')}
  ${accounts.map(
    (a) => html`<a class="account account--row" href="/accounts/${a.id}">
      <span class="op-ico op-ico--lg">${icon(KIND_ICON[a.kind] ?? 'wallet', 24)}</span>
      <span class="account__main">
        <span class="account__title">${a.title}${a.status === 'frozen' ? html` <span class="tag tag--bad">заблокирован</span>` : ''}</span>
        <span class="account__iban">${formatIban(a.iban)}</span>
      </span>
      <span class="amount">${formatAmount(a.balance)} <small>${a.currency}</small></span>
      <span class="account__go">${icon('chevron', 20)}</span>
    </a>`
  )}
</section>
<div class="actions"><a class="btn" href="/accounts/topup">${icon('plus', 18)}Пополнить</a><a class="btn btn--ghost" href="/accounts/new">Открыть счёт</a><a class="btn btn--ghost" href="/cards">Мои карты</a></div>`
  };
}
