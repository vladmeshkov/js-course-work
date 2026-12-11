import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { dmy, formatAmount } from '../../../lib/format.js';

/** Закрытие операционного дня - банковская дата, сверка проводок по валютам и кнопка закрытия. */
export default async function page({ navigate }) {
  const [{ bankDate, balance }, v] = await Promise.all([
    api.get('/admin/eod'),
    view(import.meta.url, 'admin-eod.html')
  ]);
  return {
    title: 'Операционный день',
    body: v.render({
      bankDate: dmy(bankDate),
      balance: balance.map((b) => ({
        tagClass: `tag ${b.ok ? 'tag--good' : 'tag--bad'}`,
        text: `${b.currency}: ${b.ok ? 'сходится' : 'расхождение ' + formatAmount(b.net)}`
      }))
    }),
    mount(root) {
      bindForm(root.querySelector('#eod-form'), async (data) => {
        const result = await api.post('/admin/eod', data);
        flash('success', result.message);
        await navigate('/admin/eod', { replace: true });
      });
    }
  };
}
