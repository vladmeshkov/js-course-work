import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { formatAmount, dateTime, waiting } from '../../../lib/format.js';

export default async function page() {
  const { cases, special } = await api.get('/staff/fraud');
  return {
    title: 'Антифрод',
    body: html`<div class="q-head"><h1>Антифрод</h1><div class="muted">${cases.length ? `В очереди: ${cases.length}` : 'Очередь пуста'}</div></div>
<section class="tile queue" aria-label="Задержанные переводы">
  <div class="between"><h2>Задержанные переводы</h2><span class="muted small">Сначала самые давние</span></div>
  ${cases.length ? '' : emptyState('check', 'Задержанных переводов нет.')}
  <div class="stubs">
  ${cases.map(
    (c) => html`<a class="stub" href="/staff/fraud/${c.id}">
      <span class="stub__top"><span class="muted2">№ ${c.id}, ждёт ${waiting(c.created_at)}</span><span class="stub__st tag ${c.special_control ? 'tag--bad' : 'tag--accent'}">${c.special_control ? 'особый контроль' : 'задержан'}</span></span>
      <span class="stub__name">${c.login}</span>
      <span class="stub__sum">${formatAmount(c.amount)} <small>${c.currency}</small></span>
      <span class="stub__meta">${c.interbank ? 'Перевод в другой банк' : 'Перевод клиенту банка'}, риск ${c.score} баллов</span>
    </a>`
  )}
</div>
</section>
<section class="tile">
  <h2 class="mb10">Операции особого контроля</h2>
  <p class="muted2 small mb10">Переводы на сумму не ниже порога по Закону № 165-З (порог задаётся в настройках).</p>
  ${special.length ? '' : html`<p class="muted m0">Таких операций пока нет.</p>`}
  ${special.map((c) => html`<div class="account"><div><div class="account__title">${c.login}</div><div class="account__iban">${dateTime(c.created_at)}, случай № ${c.id}</div></div><div class="amount">${formatAmount(c.amount_byn)} <small>BYN</small></div></div>`)}
</section>`
  };
}
