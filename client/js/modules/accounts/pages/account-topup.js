import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { icon } from '../../../lib/icons.js';
import { bindForm, crumbs, errorSlot, flash, formError, showErrors } from '../../../lib/ui.js';
import { formatAmount, formatIban, parseAmount } from '../../../lib/format.js';

const SOURCES = [
  ['card', 'С карты другого банка', 'card'],
  ['erip', 'Через ЕРИП', 'receipt'],
  ['cash', 'Наличными в банкомате', 'cash']
];
const QUICK = [50, 100, 500, 1000];

/** Учебное пополнение счёта: счёт, способ и сумма. Реквизиты карты не запрашиваются. */
export default async function page({ query, navigate }) {
  const { accounts } = await api.get('/accounts');
  const own = accounts.filter((a) => ['current', 'savings'].includes(a.kind) && a.status !== 'closed');
  const selected = Number(query.to) || own[0]?.id;
  return {
    title: 'Пополнить счёт',
    body: html`${crumbs([['Главная', '/cabinet'], ['Счета и карты', '/accounts'], 'Пополнить счёт'])}
<h1 class="h-ico"><img src="/img/3d/coin.webp" alt="" width="64" height="64">Пополнить счёт</h1>
<div class="chips perks"><span class="chip">Без комиссии</span><span class="chip">Деньги сразу на счёте</span><span class="chip">До 500 000 за операцию</span></div>
<form class="tile form-card" id="topup-form" novalidate>
  ${formError()}
  <div class="field"><label for="account">Куда</label>
    <select id="account" name="account">${own.map(
      (a) =>
        html`<option value="${a.id}"${a.id === selected ? ' selected' : ''}>${a.title} · ${formatAmount(a.balance)} ${a.currency} · ${formatIban(a.iban).slice(-9)}</option>`
    )}</select>${errorSlot('account')}</div>
  <fieldset class="field"><legend>Способ</legend>
    <div class="src-cards">${SOURCES.map(
      ([value, label, ico], i) =>
        html`<label class="src-card"><input type="radio" name="source" value="${value}"${i === 0 ? ' checked' : ''}><span class="src-card__in"><span class="op-ico">${icon(ico)}</span>${label}</span></label>`
    )}</div>${errorSlot('source')}</fieldset>
  <div class="field"><label for="amount">Сумма</label>
    <input id="amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="0,00">${errorSlot('amount')}
    <div class="chips mt8">${QUICK.map((v) => html`<button class="chip chip--btn" type="button" data-sum="${v}">${v}</button>`)}</div></div>
  <p class="muted small">Учебный режим: деньги поступают на счёт как из внешней системы, реквизиты карты не нужны.</p>
  <div class="actions"><button class="btn btn--lg" type="submit">Пополнить</button><a class="btn btn--ghost" href="/accounts">Отмена</a></div>
</form>`,
    mount(root) {
      const form = root.querySelector('#topup-form');
      const amount = root.querySelector('#amount');
      root.querySelectorAll('[data-sum]').forEach((b) =>
        b.addEventListener('click', () => {
          amount.value = b.dataset.sum;
          amount.focus();
        })
      );
      const key = crypto.randomUUID();
      bindForm(form, async (data) => {
        const minor = parseAmount(data.amount);
        if (minor === null) {
          showErrors(form, { fields: { amount: 'Введите сумму, например 150 или 150,50' } });
          return;
        }
        const result = await api.post(`/accounts/${data.account}/topup`, { amount: minor, source: data.source, key });
        flash('success', result.message);
        await navigate(`/accounts/${data.account}`);
      });
    }
  };
}
