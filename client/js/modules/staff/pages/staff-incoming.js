import { view } from '../../../lib/view.js';
import { api, requestKey } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';

/** Ввод входящего платежа из другого банка на счёт клиента. */
export default async function page({ navigate }) {
  const [{ banks }, v] = await Promise.all([api.get('/staff/incoming'), view(import.meta.url, 'staff-incoming.html')]);
  return {
    title: 'Входящие платежи',
    body: v.render({ banks }),
    mount(root) {
      const key = requestKey();
      bindForm(root.querySelector('#incoming-form'), async (data) => {
        const result = await api.post('/staff/incoming', { ...data, key });
        flash('success', result.message);
        await navigate('/staff/incoming', { replace: true });
      });
    }
  };
}
