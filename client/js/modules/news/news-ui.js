// Карточка новости для списка и главной. Разметка в news-card.html.
import { view } from '../../lib/view.js';
import { dmy } from '../../lib/format.js';

/** Загружает разметку и возвращает функцию (новость) -> узел карточки. */
export async function loadNewsCard() {
  const v = await view(import.meta.url, 'news-card.html');
  return (n) =>
    v.part('card', {
      href: `/news/${n.slug}`,
      img: `/img/3d/${n.img}.webp`,
      tag: n.tag,
      date: n.date,
      dateText: dmy(n.date),
      title: n.title,
      lead: n.lead
    });
}
