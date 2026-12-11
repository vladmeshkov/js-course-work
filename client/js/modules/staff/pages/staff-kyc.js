import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { dateOf } from '../../../lib/format.js';

/** Очередь анкет, ждущих проверки. */
export default async function page() {
  const [{ clients }, v] = await Promise.all([api.get('/staff/kyc'), view(import.meta.url, 'staff-kyc.html')]);
  return {
    title: 'Анкеты клиентов',
    body: v.render({
      clients: clients.map((c) => ({
        href: `/staff/kyc/${c.id}`,
        name: `${c.last_name} ${c.first_name} ${c.patronymic || ''}`,
        meta: `${c.login}, ${c.phone}, подана ${dateOf(c.created_at)}`
      }))
    })
  };
}
