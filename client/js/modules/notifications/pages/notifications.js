import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { dateTime } from '../../../lib/format.js';

const notesData = (items) => ({
  items: items.map((n) => ({
    fresh: !n.read_at,
    link: n.link,
    title: n.title,
    at: dateTime(n.created_at),
    body: n.body
  }))
});

/** Уведомления страницами по 20: «Показать ещё» догружает следующую страницу. */
export default async function page({ refreshSession }) {
  const [first, v] = await Promise.all([api.get('/notifications'), view(import.meta.url, 'notifications.html')]);
  await refreshSession(); // счётчик в шапке уменьшился на показанные
  return {
    title: 'Уведомления',
    body: v.render({ items: first.items, last: !first.next, notes: v.part('notes', notesData(first.items)) }),
    mount(root) {
      let next = first.next;
      const list = root.querySelector('#notes');
      const wrap = root.querySelector('#more-wrap');
      const btn = root.querySelector('#more');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const data = await api.get(`/notifications?before=${next}`);
          list.append(v.part('notes', notesData(data.items)));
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
