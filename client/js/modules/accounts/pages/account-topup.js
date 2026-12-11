import { api, requestKey } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, formatIban, parseAmount } from '../../../lib/format.js';

/** Учебное пополнение счёта - счёт, способ и сумма. Реквизиты карты не запрашиваются. */
export default async function page({ query, navigate }) {
  const [{ accounts }, v] = await Promise.all([api.get('/accounts'), view(import.meta.url, 'account-topup.html')]);
  const own = accounts.filter((a) => ['current', 'savings'].includes(a.kind) && a.status !== 'closed');
  const selected = Number(query.to) || own[0]?.id;
  const cur = own.find((a) => a.id === selected) ?? own[0];
  return {
    title: 'Пополнить счёт',
    body: v.render({
      accounts: own.map((a) => ({
        id: a.id,
        selected: a.id === selected,
        label: `${a.title} · ${formatAmount(a.balance)} ${a.currency} · ${formatIban(a.iban).slice(-9)}`
      })),
      sum: {
        account: cur ? cur.title : '–',
        now: cur ? `${formatAmount(cur.balance)} ${cur.currency}` : '–'
      }
    }),
    mount(root) {
      const form = root.querySelector('#topup-form');
      const amount = root.querySelector('#amount');
      root.querySelectorAll('[data-sum]').forEach((b) =>
        b.addEventListener('click', () => {
          amount.value = b.dataset.sum;
          amount.dispatchEvent(new Event('input'));
          amount.focus();
        })
      );
      const select = root.querySelector('#account');
      const set = (id, text) => (root.querySelector(`#${id}`).textContent = text);
      // Итог справа пересчитывается при смене счёта и суммы.
      const recalc = () => {
        const acc = own.find((a) => a.id === Number(select.value));
        if (!acc) return;
        const add = parseAmount(amount.value) ?? 0;
        set('sum-acc', acc.title);
        set('sum-now', `${formatAmount(acc.balance)} ${acc.currency}`);
        set('sum-add', `${formatAmount(add)} ${acc.currency}`);
        set('sum-after', `${formatAmount(Number(acc.balance) + add)} ${acc.currency}`);
      };
      select.addEventListener('change', recalc);
      amount.addEventListener('input', recalc);
      recalc();
      // Один ключ на открытие страницы - повторная отправка после сбоя сети не зачислит деньги дважды.
      const key = requestKey();
      bindForm(form, async (data) => {
        const result = await api.post(`/accounts/${data.account}/topup`, {
          amount: data.amount,
          source: data.source,
          key
        });
        flash('success', result.message);
        await navigate(`/accounts/${data.account}`);
      });
    }
  };
}
