import { accountOptions } from '../../../lib/account-ui.js';
import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm } from '../../../lib/ui.js';
import { keepSecret } from '../card-secret.js';

/** Выпуск карты - платёжная система, счёт и PIN-код. */
export default async function page({ navigate }) {
  const [{ accounts, systems }, v] = await Promise.all([api.get('/cards/new'), view(import.meta.url, 'card-new.html')]);
  return {
    title: 'Выпустить карту',
    body: v.render({
      systems: Object.entries(systems).map(([code, name]) => ({ code, name })),
      accounts: accountOptions(accounts, null)
    }),
    mount(root) {
      bindForm(root.querySelector('#card-form'), async (data, form) => {
        form.elements.pin.value = '';
        const result = await api.post('/cards', data);
        keepSecret(result.secret);
        await navigate(`/cards/${result.id}`);
      });
    }
  };
}
