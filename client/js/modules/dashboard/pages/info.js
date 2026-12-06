import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { crumbs } from '../../../lib/ui.js';

/** Статические страницы: /info/privacy, /info/terms, /info/tariffs, /info/license и /forgot. */
export default async function page({ params }) {
  const { title, blocks } = await api.get(`/info/${params.slug ?? 'forgot'}`);
  return {
    title,
    body: html`${crumbs([['Главная', '/'], title])}
<section class="tile info">
  ${params.slug ? html`<h1>${title}</h1>` : html`<h1 class="h-ico"><img src="/img/3d/key.webp" alt="" width="64" height="64">${title}</h1>`}
  ${blocks.map((b) => html`<h2>${b[0]}</h2><p>${b[1]}</p>`)}
</section>`
  };
}
