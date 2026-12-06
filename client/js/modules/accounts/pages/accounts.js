import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { icon } from '../../../lib/icons.js';
import { crumbs, emptyState } from '../../../lib/ui.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { cardClass, cardFace } from '../../cards/card-face.js';

const KIND_ICON = { current: 'wallet', savings: 'safe', deposit: 'coins', loan: 'percent' };

/** Счета и карты: список счетов со значками и карты клиента лицевой стороной. */
export default async function page() {
  const [{ accounts }, { cards, systems }] = await Promise.all([api.get('/accounts'), api.get('/cards')]);
  return {
    title: 'Счета и карты',
    body: html`${crumbs([['Главная', '/cabinet'], 'Счета и карты'])}
<h1>Счета и карты</h1>
<section class="tile">
  <div class="between mb10"><h2>Счета</h2><span class="actions"><a class="btn btn--small" href="/accounts/topup">${icon('plus', 16)}Пополнить</a><a class="btn btn--ghost btn--small" href="/accounts/new">Открыть счёт</a></span></div>
  ${accounts.length ? '' : emptyState('wallet', 'Счетов пока нет. Откройте первый счёт за минуту.')}
  ${accounts.map(
    (a) => html`<a class="account account--row" href="/accounts/${a.id}">
      <span class="op-ico op-ico--lg">${icon(KIND_ICON[a.kind] ?? 'wallet', 24)}</span>
      <span class="account__main">
        <span class="account__title">${a.title}${a.status === 'frozen' ? html` <span class="tag tag--bad">заблокирован</span>` : ''}</span>
        <span class="account__iban">${formatIban(a.iban)}</span>
      </span>
      <span class="amount">${formatAmount(a.balance)} <small>${a.currency}</small>${a.held > 0 ? html`<small class="amount__held">доступно ${formatAmount(a.balance - a.held)}</small>` : ''}</span>
      <span class="account__go">${icon('chevron', 20)}</span>
    </a>`
  )}
</section>
<section class="tile">
  <div class="between mb10"><h2>Карты</h2><span class="muted small">${cards.length ? 'Нажмите на карту, чтобы открыть лимиты и операции' : 'Карт пока нет'}</span></div>
  <div class="card-row">
    ${cards.map((c) => html`<a class="${cardClass(c)}" href="/cards/${c.id}" aria-label="Карта ${systems[c.system]} с номером, оканчивающимся на ${c.last4}">${cardFace(c, systems)}</a>`)}
    <a class="bank-card bank-card--new" href="/cards/new"><span>${icon('plus', 28)}Выпустить карту</span></a>
  </div>
</section>`
  };
}
