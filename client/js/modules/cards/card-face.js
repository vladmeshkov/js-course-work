// Лицевая сторона карты для страниц «Счета и карты», «Мои карты» и карточки карты. Разметка в card-face.html.
import { view } from '../../lib/view.js';

/** Классы лицевой стороны карты - система и признак блокировки. */
export function cardClass(card) {
  return `bank-card bank-card--${card.system}${card.status === 'blocked' ? ' bank-card--blocked' : ''}`;
}

/** Загружает разметку и возвращает функцию (карта, названия систем) -> узел с содержимым лицевой стороны. */
export async function loadCardFace() {
  const v = await view(import.meta.url, 'card-face.html');
  return (card, systems) =>
    v.part('face', {
      system: systems[card.system],
      number: `•••• •••• •••• ${card.last4}`,
      holder: card.holder,
      expires: card.expires,
      blocked: card.status === 'blocked'
    });
}

/** Данные карты для ссылки со списка - классы, адрес, подпись и лицевая сторона. */
export function cardLink(card, systems, face) {
  return {
    cls: cardClass(card),
    href: `/cards/${card.id}`,
    label: `Карта ${systems[card.system]} с номером, оканчивающимся на ${card.last4}`,
    face: face(card, systems)
  };
}
