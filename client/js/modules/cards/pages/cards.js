import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';

/** Мои карты - при наличии карт открывается первая, иначе предложение выпустить карту. */
export default async function page() {
  const { cards } = await api.get('/cards');
  if (cards.length) return { redirect: `/cards/${cards[0].id}` };
  const v = await view(import.meta.url, 'cards.html');
  return { title: 'Карты', body: v.render() };
}
