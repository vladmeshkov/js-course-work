import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, formError, flash } from '../../../lib/ui.js';
import { formatAmount, percent } from '../../../lib/format.js';
import { asideCard } from '../../../lib/aside.js';

/** Досрочное закрытие вклада: расчёт пересчёта процентов и подтверждение. */
export default async function page({ params, navigate }) {
  const { quote } = await api.get(`/deposits/${params.id}/close`);
  const d = quote.deposit;
  return {
    title: 'Досрочное закрытие вклада',
    body: html`<h1>Закрыть вклад досрочно</h1>
<div class="with-aside">
<form class="tile form" id="close-form" data-confirm="Закрыть вклад досрочно? Проценты будут пересчитаны, отменить закрытие нельзя.">
  <p class="muted m0">При досрочном закрытии весь срок пересчитывается по ставке «до востребования» (${percent(d.demand_rate_percent)}%). Излишне начисленные проценты удерживаются.</p>
  <dl class="facts">
    <div><dt>Сумма на вкладе</dt><dd>${formatAmount(d.balance)} ${d.currency}</dd></div>
    <div><dt>Проценты по ставке вклада</dt><dd>${formatAmount(quote.paidInterest)}</dd></div>
    <div><dt>Проценты по ставке до востребования</dt><dd>${formatAmount(quote.demandInterest)}</dd></div>
    <div><dt>Пересчёт</dt><dd>${quote.adjustment >= 0 ? '+' : ''}${formatAmount(quote.adjustment)}</dd></div>
  </dl>
  <div><div class="muted2">Вы получите на текущий счёт</div><div class="balance-big balance-mid">${formatAmount(quote.payout)} <small class="muted unit unit--sm">${d.currency}</small></div></div>
  ${formError()}
  <div class="actions"><button class="btn btn--bad" type="submit">Закрыть вклад</button><a class="btn btn--ghost btn--quiet" href="/deposits/${d.id}">Отмена</a></div>
</form>
${asideCard({
  img: '/img/3d/deposit.webp',
  heading: 'Перед закрытием',
  tips: [
    ['percent', 'Перерасчёт процентов', 'Весь срок пересчитывается по ставке «до востребования».'],
    ['wallet', 'Деньги на счёт', 'Сумма поступит на текущий счёт сразу после закрытия.'],
    ['coins', 'Доход по ставке вклада', 'Сохраняется, если дождаться окончания срока.']
  ]
})}
</div>`,
    mount(root) {
      bindForm(root.querySelector('#close-form'), async () => {
        await api.post(`/deposits/${d.id}/close`);
        flash('success', 'Вклад закрыт, деньги возвращены на текущий счёт');
        await navigate('/accounts');
      });
    }
  };
}
