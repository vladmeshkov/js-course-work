import { view } from '../../../lib/view.js';
import { api, requestKey } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';

/** Касса операциониста - взнос и выдача наличных по счёту клиента. */
export default async function page({ navigate }) {
  return {
    title: 'Касса',
    body: (await view(import.meta.url, 'staff-cash.html')).render(),
    mount(root) {
      const key = requestKey();
      bindForm(root.querySelector('#cash-form'), async (data) => {
        const result = await api.post('/staff/cash', { ...data, key });
        flash('success', result.message);
        await navigate('/staff/cash', { replace: true });
      });
    }
  };
}
