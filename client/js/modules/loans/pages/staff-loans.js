import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { formatAmount, percent, waiting } from '../../../lib/format.js';

/** Очередь заявок на кредит, ожидающих решения кредитного специалиста. */
export default async function page() {
  const { applications } = await api.get('/staff/loans');
  return {
    title: 'Заявки на кредит',
    body: html`<div class="q-head"><h1>Заявки на кредит</h1><div class="muted">${applications.length ? `В очереди: ${applications.length}` : 'Очередь пуста'}</div></div>
<section class="tile queue" aria-label="Очередь заявок">
  <div class="between"><h2>Ожидают решения</h2><span class="muted small">Сначала самые давние</span></div>
  ${applications.length ? '' : emptyState('check', 'Заявок на рассмотрении нет. Все решения приняты.')}
  <div class="stubs">
  ${applications.map(
    (a) => html`<a class="stub" href="/staff/loans/${a.id}">
      <span class="stub__top"><span class="muted2">№ ${a.id}, ждёт ${waiting(a.created_at)}</span><span class="stub__st tag tag--accent">на рассмотрении</span></span>
      <span class="stub__name">${a.last_name} ${a.first_name}</span>
      <span class="stub__sum">${formatAmount(a.amount)} <small>BYN</small></span>
      <span class="stub__meta">${a.product_name}, балл ${a.score}, нагрузка ${percent(a.dti_percent)}%</span>
    </a>`
  )}
</div>
</section>`
  };
}
