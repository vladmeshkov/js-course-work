import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash } from '../../../lib/ui.js';
import { dmy, formatAmount } from '../../../lib/format.js';
import { asideCard } from '../../../lib/aside.js';

export default async function page({ navigate }) {
  const { bankDate, balance } = await api.get('/admin/eod');
  return {
    title: 'Операционный день',
    body: html`<h1 class="h-ico"><img src="/img/3d/calendar.webp" alt="" width="64" height="64">Операционный день</h1>
<div class="with-aside">
<section class="tile form">
  <div><div class="muted2">Текущая банковская дата</div><div class="balance-big">${dmy(bankDate)}</div></div>
  <p class="muted m0">При закрытии дня банковская дата сдвигается вперёд, начисляются проценты по вкладам, закрываются вклады с наступившим сроком. Для показа можно прокрутить несколько дней.</p>
  <form class="actions actions--end" id="eod-form" novalidate data-confirm="Закрыть операционный день? Банковская дата сдвинется вперёд, будут начислены проценты и списаны платежи. Отменить это нельзя.">
    <div class="field w140"><label for="days">Сколько дней</label><input id="days" name="days" type="number" min="1" max="400" value="1">${errorSlot('days')}</div>
    <button class="btn" type="submit">Закрыть день</button>
    ${formError()}
  </form>
  <div>
    <div class="muted2 mb6">Контроль двойной записи (сумма остатков по валютам)</div>
    <div class="cur-checks cur-checks--start">${balance.map((b) => html`<span class="tag ${b.ok ? 'tag--good' : 'tag--bad'}">${b.currency}: ${b.ok ? 'сходится' : 'расхождение ' + formatAmount(b.net)}</span>`)}</div>
  </div>
</section>
${asideCard({
  heading: 'Что происходит при закрытии дня',
  tips: [
    ['percent', 'Проценты по вкладам', 'Начисляются за день, по срочным вкладам в дату выплаты.'],
    ['coins', 'Сроки вкладов', 'Вклады с наступившим сроком закрываются, деньги уходят на счёт.'],
    ['receipt', 'Кредиты', 'Списываются плановые платежи, считаются просрочка и пеня.'],
    ['transfer', 'Клиринг', 'Межбанковские платежи уходят одним пакетом.'],
    ['check', 'Контроль', 'Сумма остатков по каждой валюте должна сходиться.']
  ]
})}
</div>`,
    mount(root) {
      bindForm(root.querySelector('#eod-form'), async (data) => {
        const result = await api.post('/admin/eod', data);
        flash('success', result.message);
        await navigate('/admin/eod', { replace: true });
      });
    }
  };
}
