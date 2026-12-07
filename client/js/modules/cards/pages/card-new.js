import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, crumbs, errorSlot, formError } from '../../../lib/ui.js';
import { formatAmount } from '../../../lib/format.js';
import { keepSecret } from '../card-secret.js';
import { asideCard } from '../../../lib/aside.js';

/** Выпуск карты: платёжная система, счёт и PIN-код. */
export default async function page({ navigate }) {
  const { accounts, systems } = await api.get('/cards/new');
  return {
    title: 'Выпустить карту',
    body: html`${crumbs([['Главная', '/cabinet'], ['Карты', '/cards'], 'Выпуск'])}
<h1 class="h-ico"><img src="/img/3d/card.webp" alt="" width="64" height="64">Выпустить карту</h1>
<div class="with-aside">
<form class="tile form" id="card-form" novalidate>
  ${formError()}
  <div class="field"><label for="system">Платёжная система</label>
    <select id="system" name="system">${Object.entries(systems).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
    ${errorSlot('system')}</div>
  <div class="field"><label for="accountId">Привязать к счёту</label>
    <select id="accountId" name="accountId">${accounts.map((a) => html`<option value="${a.id}">${a.title}, ${formatAmount(a.balance)} ${a.currency}</option>`)}</select>
    ${errorSlot('accountId')}</div>
  <div class="field"><label for="pin">PIN-код (4 цифры)</label>
    <input id="pin" name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password">${errorSlot('pin')}</div>
  <p class="muted2 m0 small">Номер карты и CVV будут показаны один раз после выпуска. В базе хранится только зашифрованный номер и хэши PIN и CVV.</p>
  <div><button class="btn btn--lg" type="submit">Выпустить</button></div>
</form>
${asideCard({
  img: '/img/3d/card.webp',
  heading: 'О карте',
  tips: [
    ['card', 'Виртуальная карта', 'Готова сразу после выпуска, платить можно в интернете.'],
    ['lock', 'PIN и CVV', 'В базе хранятся только хэши, номер карты зашифрован.'],
    ['shield', 'Лимиты и блокировка', 'Меняются в карточке карты в любой момент.']
  ]
})}
</div>`,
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
