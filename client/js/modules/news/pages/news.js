import { view } from '../../../lib/view.js';
import { NEWS } from '../news-data.js';
import { loadNewsCard } from '../news-ui.js';

/** Новости банка. */
export default async function page() {
  const [v, card] = await Promise.all([view(import.meta.url, 'news.html'), loadNewsCard()]);
  return { title: 'Новости', body: v.render({ cards: NEWS.map(card) }) };
}
