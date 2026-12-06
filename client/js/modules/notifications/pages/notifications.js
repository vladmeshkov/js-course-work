import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { dateTime } from '../../../lib/format.js';

export default async function page({ refreshSession }) {
  const { items } = await api.get('/notifications');
  await refreshSession(); // счётчик в шапке: теперь всё прочитано
  return {
    title: 'Уведомления',
    body: html`<h1>Уведомления</h1>
<section class="tile">
  ${items.length ? '' : emptyState('bell', 'Уведомлений пока нет. Здесь появятся сообщения о платежах и операциях.')}
  ${items.map(
    (n) => html`<div class="note${n.read_at ? '' : ' note--new'}">
      <div class="note__head"><b>${n.link ? html`<a class="link" href="${n.link}">${n.title}</a>` : n.title}</b><span class="muted2 small">${dateTime(n.created_at)}</span></div>
      ${n.body ? html`<div class="muted">${n.body}</div>` : ''}
    </div>`
  )}
</section>`
  };
}
