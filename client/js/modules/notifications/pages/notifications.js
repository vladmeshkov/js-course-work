import { html } from '../../../lib/html.js';
import { emptyState } from '../../../lib/ui.js';
import { api } from '../../../lib/api.js';
import { dateTime } from '../../../lib/format.js';

/** Одно уведомление; новые (непрочитанные до показа) выделены. */
const note = (n) => html`<div class="note${n.read_at ? '' : ' note--new'}">
  <div class="note__head"><b>${n.link ? html`<a class="link" href="${n.link}">${n.title}</a>` : n.title}</b><span class="muted2 small">${dateTime(n.created_at)}</span></div>
  ${n.body ? html`<div class="muted">${n.body}</div>` : ''}
</div>`;

/** Уведомления страницами по 20: «Показать ещё» догружает следующую страницу. */
export default async function page({ refreshSession }) {
  const first = await api.get('/notifications');
  await refreshSession(); // счётчик в шапке уменьшился на показанные
  return {
    title: 'Уведомления',
    body: html`<h1>Уведомления</h1>
<section class="tile">
  ${first.items.length ? '' : emptyState('bell', 'Уведомлений пока нет. Здесь появятся сообщения о платежах и операциях.')}
  <div id="notes">${first.items.map(note)}</div>
  <div class="more"${first.next ? '' : ' hidden'} id="more-wrap"><button class="btn btn--ghost" type="button" id="more">Показать ещё</button></div>
</section>`,
    mount(root) {
      let next = first.next;
      const list = root.querySelector('#notes');
      const wrap = root.querySelector('#more-wrap');
      const btn = root.querySelector('#more');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const data = await api.get(`/notifications?before=${next}`);
          list.insertAdjacentHTML('beforeend', String(html`${data.items.map(note)}`));
          next = data.next;
          wrap.hidden = !next;
          await refreshSession();
        } finally {
          btn.disabled = false;
        }
      });
    }
  };
}
