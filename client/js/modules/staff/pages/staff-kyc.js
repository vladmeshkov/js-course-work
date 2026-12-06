import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { dateOf } from '../../../lib/format.js';

export default async function page() {
  const { clients } = await api.get('/staff/kyc');
  return {
    title: 'Анкеты клиентов',
    body: html`<h1>Анкеты клиентов</h1>
<section class="tile">
  ${clients.length ? '' : emptyState('check', 'Новых анкет нет. Все заявки проверены.')}
  ${clients.map((c) => html`<a class="account" href="/staff/kyc/${c.id}"><div><div class="account__title">${c.last_name} ${c.first_name} ${c.patronymic || ''}</div><div class="account__iban">${c.login}, ${c.phone}, подана ${dateOf(c.created_at)}</div></div><span class="link">Проверить &nbsp;→</span></a>`)}
</section>`
  };
}
