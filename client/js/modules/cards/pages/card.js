import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, formatIban, dmy } from '../../../lib/format.js';
import { cardClass, loadCardFace } from '../card-face.js';
import { opIconOf } from '../../../lib/icons.js';
import { takeSecret } from '../card-secret.js';

const STATUS_TEXT = { active: 'Активна', closed: 'Закрыта', blocked: 'Заблокирована' };

/** Карточка карты - статус, лимиты, учебная покупка и операции. Номер и CVV показываются один раз после выпуска. */
export default async function page({ params, navigate }) {
  const [{ card, operations, systems, cards }, v, face] = await Promise.all([
    api.get(`/cards/${params.id}`),
    view(import.meta.url, 'card.html'),
    loadCardFace()
  ]);
  const secret = takeSecret(card.id);
  const active = card.status === 'active';
  // закрытая карта открывается по прямой ссылке (из истории) - только сведения и операции, без действий
  const closed = card.status === 'closed';
  const money = (value) => `${formatAmount(value)} ${card.currency}`;
  return {
    title: `Карта *${card.last4}`,
    body: v.render({
      card,
      secret: secret && { number: secret.number.replace(/(.{4})/g, '$1 ').trim(), cvv: secret.cvv },
      cardClass: cardClass(card),
      face: face(card, systems),
      thumbs: cards.map((c) => ({
        cls: `card-thumb${c.id === card.id ? ' is-active' : ''}`,
        href: `/cards/${c.id}`,
        current: c.id === card.id ? 'true' : null,
        label: `${systems[c.system]} •••• ${c.last4}`
      })),
      heading: `Карта ${systems[card.system]} •••• ${card.last4}`,
      statusClass: `card-status__badge card-status__badge--${active ? 'ok' : 'bad'}`,
      statusText: STATUS_TEXT[card.status] ?? 'Заблокирована',
      iban: formatIban(card.iban),
      limits: { perOp: money(card.per_op_limit), daily: money(card.daily_limit), monthly: money(card.monthly_limit) },
      closed,
      active,
      blockConfirm: active ? 'Заблокировать карту? Оплаты по ней будут отклоняться до разблокировки.' : null,
      blockAction: active ? 'block' : 'unblock',
      limitFields: [
        ['perOp', `На одну операцию, ${card.currency}`, card.per_op_limit],
        ['daily', `В сутки, ${card.currency}`, card.daily_limit],
        ['monthly', `В месяц, ${card.currency}`, card.monthly_limit]
      ].map(([name, label, value]) => ({ name, label, value: formatAmount(value) })),
      amountLabel: `Сумма, ${card.currency}`,
      operations: operations.map((o) => ({
        op: opIconOf('card_purchase', o.place),
        place: o.place || 'Покупка',
        meta: `${dmy(o.bank_date)}${o.online ? ', интернет' : ''}`,
        sum: `−${money(o.amount)}`
      }))
    }),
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
