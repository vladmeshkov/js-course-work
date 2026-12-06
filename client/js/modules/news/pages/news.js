import { html } from '../../../lib/html.js';
import { crumbs } from '../../../lib/ui.js';
import { NEWS } from '../news-data.js';
import { newsCard } from '../news-ui.js';

/** Новости банка. */
export default async function page() {
  return {
    title: 'Новости',
    body: html`${crumbs([['Главная', '/'], 'Новости'])}
<h1 class="h-ico"><img src="/img/3d/envelope.webp" alt="" width="64" height="64">Новости</h1>
<section class="news-grid">${NEWS.map(newsCard)}</section>`
  };
}
