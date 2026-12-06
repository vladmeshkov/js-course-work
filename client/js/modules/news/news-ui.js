import { html } from '../../lib/html.js';
import { dmy } from '../../lib/format.js';

/** Карточка новости для списка и главной. */
export function newsCard(n) {
  return html`<a class="news-card" href="/news/${n.slug}">
  <img class="news-card__img" src="/img/3d/${n.img}.webp" alt="" width="72" height="72" loading="lazy">
  <span class="news-card__meta"><span class="tag tag--accent">${n.tag}</span><time datetime="${n.date}">${dmy(n.date)}</time></span>
  <b class="news-card__title">${n.title}</b>
  <span class="news-card__lead">${n.lead}</span>
</a>`;
}
