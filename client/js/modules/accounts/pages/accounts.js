import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { iconRef } from '../../../lib/icons.js';
import { formatAmount, formatIban } from '../../../lib/format.js';
import { cardLink, loadCardFace } from '../../cards/card-face.js';

const KIND_ICON = { current: 'wallet', savings: 'safe', deposit: 'coins', loan: 'percent' };

/** Счета и карты - список счетов со значками и карты клиента лицевой стороной. */
export default async function page() {
  const [{ accounts }, { cards, systems }, v, face] = await Promise.all([
    api.get('/accounts'),
    api.get('/cards'),
    view(import.meta.url, 'accounts.html'),
    loadCardFace()
  ]);
  return {
    title: 'Счета и карты',
    body: v.render({
      accounts: accounts.map((a) => ({
        href: `/accounts/${a.id}`,
        icon: iconRef(KIND_ICON[a.kind] ?? 'wallet'),
        title: a.title,
        frozen: a.status === 'frozen',
        iban: formatIban(a.iban),
        balance: formatAmount(a.balance),
        currency: a.currency,
        available: a.held > 0 ? `доступно ${formatAmount(a.balance - a.held)}` : ''
      })),
      cardsHint: cards.length ? 'Нажмите на карту, чтобы открыть лимиты и операции' : 'Карт пока нет',
      cards: cards.map((c) => cardLink(c, systems, face))
    })
  };
}
