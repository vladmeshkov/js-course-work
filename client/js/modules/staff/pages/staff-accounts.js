import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { flash } from '../../../lib/ui.js';
import { bindChoiceForm } from '../choice-form.js';

/** Поиск счетов клиента и блокировка или разблокировка счёта с указанием причины. */
export default async function page({ query, navigate }) {
  const q = String(query.q ?? '').trim();
  const [{ accounts }, v] = await Promise.all([
    api.get('/staff/accounts', { q }),
    view(import.meta.url, 'staff-accounts.html')
  ]);
  return {
    title: 'Счета клиентов',
    body: v.render({
      q,
      accounts: accounts.map((a) => ({
        id: a.id,
        title: `${a.last_name} ${a.first_name}, ${a.title}`,
        info: `${formatIban(a.iban)}, ${formatAmount(a.balance)} ${a.currency}`,
        open: a.status === 'open',
        frozen: a.status !== 'open',
        status: a.status === 'open' ? 'открыт' : 'заблокирован'
      }))
    }),
    mount(root) {
      root.querySelector('#search-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const value = new FormData(event.target).get('q').trim();
        navigate(value ? `/staff/accounts?q=${encodeURIComponent(value)}` : '/staff/accounts', {
          // повторный поиск той же строки не добавляет запись в историю браузера
          replace: value === q
        });
      });
      root.querySelectorAll('form[data-freeze]').forEach((form) =>
        bindChoiceForm(form, async (data, action) => {
          const result = await api.post(`/staff/accounts/${form.dataset.freeze}/freeze`, {
            action,
            reason: data.reason
          });
          flash('success', result.message);
          await navigate(location.pathname + location.search, { replace: true });
        })
      );
    }
  };
}
