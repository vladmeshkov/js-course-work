import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { flagOf } from '../../../lib/flags.js';
import { CURRENCIES, CURRENCY_INFO } from '../../../currencies.js';

// пояснение к виду счёта (текст для текущего счёта стоит и в разметке)
const NOTES = {
  current: 'Текущий счёт нужен для платежей, переводов и карт.',
  savings: 'Накопительный счёт нужен для откладывания денег: платежи и карты к нему не привязываются.'
};

/** Открытие счёта: валюта, вид счёта и талон с реквизитами. */
export default async function page({ navigate }) {
  const v = await view(import.meta.url, 'account-new.html');
  return {
    title: 'Открыть счёт',
    body: v.render({
      currencies: CURRENCIES.map((c) => ({
        code: c,
        name: CURRENCY_INFO[c].name,
        flag: flagOf(CURRENCY_INFO[c].code),
        checked: c === 'BYN'
      }))
    }),
    mount(root) {
      const form = root.querySelector('#acc-form');
      const cur = root.querySelector('#acc-cur');
      const note = root.querySelector('#kind-note');
      // выбранная валюта попадает на талон, к виду счёта показывается пояснение
      form.addEventListener('change', (event) => {
        if (event.target.name === 'currency') cur.textContent = event.target.value;
        if (event.target.name === 'kind') note.textContent = NOTES[event.target.value];
      });
      bindForm(form, async (data) => {
        const result = await api.post('/accounts', data);
        flash('success', result.message);
        await navigate(`/accounts/${result.id}`);
      });
    }
  };
}
