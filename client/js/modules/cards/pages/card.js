import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, crumbs, errorSlot, flash, formError } from '../../../lib/ui.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';
import { cardClass, cardFace } from '../card-face.js';
import { opIcon } from '../../../lib/icons.js';
import { takeSecret } from '../card-secret.js';

/** Поле суммы лимита с местом под ошибку. */
const limitField = (name, label, value) =>
  html`<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" inputmode="decimal" value="${formatAmount(value)}">${errorSlot(name)}</div>`;

/** Карточка карты: статус, лимиты, имитация покупки и операции. Номер и CVV показываются один раз после выпуска. */
export default async function page({ params, navigate }) {
  const { card, operations, systems, cards } = await api.get(`/cards/${params.id}`);
  const secret = takeSecret(card.id);
  const active = card.status === 'active';
  // закрытая карта открывается по прямой ссылке (из истории): только сведения и операции, без действий
  const closed = card.status === 'closed';
  return {
    title: `Карта *${card.last4}`,
    body: html`${crumbs([['Главная', '/cabinet'], ['Счета и карты', '/accounts'], 'Карты'])}
${
  secret
    ? html`<div class="alert alert--info" role="status">
  <b>Сохраните данные карты, больше они показаны не будут.</b><br>
  Номер: <b>${secret.number.replace(/(.{4})/g, '$1 ').trim()}</b>, срок ${card.expires}, CVV <b>${secret.cvv}</b>
</div>`
    : ''
}
<h1>Мои карты</h1>
<section class="card-top">
  <div class="card-top__visual">
    <span class="${cardClass(card)}">${cardFace(card, systems)}</span>
    <nav class="card-top__thumbs" aria-label="Выбор карты">
      ${cards.map(
        (c) =>
          html`<a class="card-thumb${c.id === card.id ? ' is-active' : ''}" href="/cards/${c.id}"${c.id === card.id ? ' aria-current="true"' : ''}>${systems[c.system]} •••• ${c.last4}</a>`
      )}
      <a class="card-thumb card-thumb--new" href="/cards/new">+ Новая карта</a>
    </nav>
  </div>
  <div class="panel card-top__info">
    <div class="card-status"><h2>Карта ${systems[card.system]} •••• ${card.last4}</h2><span class="card-status__badge card-status__badge--${active ? 'ok' : 'bad'}">${active ? 'Активна' : closed ? 'Закрыта' : 'Заблокирована'}</span></div>
    <dl class="sum-list">
      <div><dt>Счёт карты</dt><dd>${card.account_title}</dd></div>
      <div><dt>IBAN</dt><dd>${formatIban(card.iban)}</dd></div>
      <div><dt>Лимит на операцию</dt><dd>${formatAmount(card.per_op_limit)} ${card.currency}</dd></div>
      <div><dt>Лимит в сутки</dt><dd>${formatAmount(card.daily_limit)} ${card.currency}</dd></div>
      <div><dt>Лимит в месяц</dt><dd>${formatAmount(card.monthly_limit)} ${card.currency}</dd></div>
    </dl>
    ${
      closed
        ? ''
        : html`<div class="actions">
      <form id="block-form"${active ? html` data-confirm="Заблокировать карту? Оплаты по ней будут отклоняться до разблокировки."` : ''}><input type="hidden" name="action" value="${active ? 'block' : 'unblock'}">
        ${active ? html`<button class="btn btn--ghost btn--bad" type="submit">Заблокировать</button>` : html`<button class="btn btn--good" type="submit">Разблокировать</button>`}</form>
      <form id="close-form" data-confirm="Закрыть карту? Пользоваться ей будет нельзя, для новой карты нужен новый выпуск."><button class="link-button text-bad" type="submit">Закрыть карту</button></form>
    </div>`
    }
  </div>
</section>
${
  closed
    ? ''
    : html`<section class="row">
  <form class="panel form grow" id="limits-form" novalidate>
    <h2>Лимиты</h2>
    ${formError()}
    ${limitField('perOp', `На одну операцию, ${card.currency}`, card.per_op_limit)}
    ${limitField('daily', `В сутки, ${card.currency}`, card.daily_limit)}
    ${limitField('monthly', `В месяц, ${card.currency}`, card.monthly_limit)}
    <label class="switch-row"><span><b>Онлайн-покупки</b><small>Оплата в интернете с подтверждением 3-D Secure</small></span><span class="switch"><input type="checkbox" name="online" role="switch"${card.online_enabled ? ' checked' : ''}><i></i></span></label>
    <div><button class="btn btn--ghost" type="submit">Сохранить</button></div>
  </form>
  <form class="panel form grow" id="purchase-form" novalidate>
    <h2>Оплатить картой</h2>
    <p class="muted2 m0 small">Учебная имитация терминала: проверяются статус, лимиты и разрешение интернет-платежей.</p>
    ${formError()}
    <div class="field"><label for="place">Где</label><input id="place" name="place" value="Магазин «Евроопт»">${errorSlot('place')}</div>
    <div class="field"><label for="amount">Сумма, ${card.currency}</label><input id="amount" name="amount" inputmode="decimal">${errorSlot('amount')}</div>
    <label class="check"><input type="checkbox" name="online"> Оплата в интернете</label>
    <div><button class="btn" type="submit">Оплатить</button></div>
  </form>
</section>`
}
<section class="panel">
  <h2 class="mb10">Операции по карте</h2>
  ${operations.length ? '' : html`<p class="muted m0">Операций пока нет.</p>`}
  ${operations.map(
    (
      o
    ) => html`<div class="op op--icon">${opIcon('card_purchase', o.place)}<div class="op__main"><div class="op__title">${o.place || 'Покупка'}</div><div class="op__meta">${dmy(o.bank_date)}${o.online ? ', интернет' : ''}</div></div>
      <div class="op__sum">−${formatAmount(o.amount)} ${card.currency}</div></div>`
  )}
</section>
`,
    mount(root) {
      // после действия страница карты перерисовывается с новыми данными и сообщением
      const reload = async (result) => {
        flash('success', result.message);
        await navigate(`/cards/${card.id}`, { replace: true });
      };
      bindForm(root.querySelector('#block-form'), async (data) =>
        reload(await api.post(`/cards/${card.id}/block`, data))
      );
      bindForm(root.querySelector('#close-form'), async () => {
        const result = await api.post(`/cards/${card.id}/close`);
        flash('success', result.message);
        await navigate('/cards');
      });
      bindForm(root.querySelector('#limits-form'), async (data) =>
        reload(await api.post(`/cards/${card.id}/limits`, data))
      );
      bindForm(root.querySelector('#purchase-form'), async (data) =>
        reload(await api.post(`/cards/${card.id}/purchase`, data))
      );
    }
  };
}
