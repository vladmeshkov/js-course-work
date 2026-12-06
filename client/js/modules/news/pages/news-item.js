import { html } from '../../../lib/html.js';
import { crumbs } from '../../../lib/ui.js';
import { dmy } from '../../../lib/format.js';
import { NEWS } from '../news-data.js';
import { asideCard } from '../../../lib/aside.js';

/** Одна новость, справа ещё три свежие. */
export default async function page({ params }) {
  const n = NEWS.find((x) => x.slug === params.slug);
  if (!n) return { redirect: '/news' };
  const more = NEWS.filter((x) => x !== n).slice(0, 3);
  return {
    title: n.title,
    body: html`${crumbs([['Главная', '/'], ['Новости', '/news'], n.title])}
<div class="with-aside">
<article class="tile news-item">
  <img class="news-item__img" src="/img/3d/${n.img}.webp" alt="" width="140" height="140">
  <div class="news-card__meta"><span class="tag tag--accent">${n.tag}</span><time datetime="${n.date}">${dmy(n.date)}</time></div>
  <h1>${n.title}</h1>
  <p class="news-item__lead">${n.lead}</p>
  ${n.body.map((p) => html`<p>${p}</p>`)}
</article>
${asideCard({
  heading: 'Другие новости',
  links: more.map((x) => [`/news/${x.slug}`, x.title, `${x.tag}, ${dmy(x.date)}`])
})}
</div>`
  };
}
