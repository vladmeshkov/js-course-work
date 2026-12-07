import { html } from '../../../lib/html.js';
import { api, requestKey } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash } from '../../../lib/ui.js';
import { asideCard } from '../../../lib/aside.js';

export default async function page({ navigate }) {
  return {
    title: 'Касса',
    body: html`<h1 class="h-ico"><img src="/img/3d/cash.webp" alt="" width="64" height="64">Касса</h1>
<div class="with-aside">
<form class="tile form" id="cash-form" novalidate>
  ${formError()}
  <div class="field"><label for="direction">Операция</label>
    <select id="direction" name="direction"><option value="in" selected>Взнос наличных</option><option value="out">Выдача наличных</option></select>${errorSlot('direction')}</div>
  <div class="field"><label for="iban">Номер счёта клиента (IBAN)</label><input id="iban" name="iban" autocomplete="off">${errorSlot('iban')}</div>
  <div class="field"><label for="amount">Сумма (в валюте счёта)</label><input id="amount" name="amount" inputmode="decimal">${errorSlot('amount')}</div>
  <div><button class="btn btn--lg" type="submit">Провести</button></div>
</form>
${asideCard({
  img: '/img/3d/cash.webp',
  heading: 'Кассовые операции',
  tips: [
    ['cash', 'Взнос и выдача', 'Проводятся через кассу банка двойной записью.'],
    ['user', 'Документ клиента', 'Сверьте паспорт клиента перед операцией.'],
    ['receipt', 'Журнал аудита', 'Каждая операция записывается в журнал.']
  ]
})}
</div>`,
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
