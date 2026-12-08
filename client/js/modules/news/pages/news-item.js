import { view } from '../../../lib/view.js';
import { dmy } from '../../../lib/format.js';
import { NEWS } from '../news-data.js';

/** Одна новость, справа ещё три свежие. */
export default async function page({ params }) {
  const n = NEWS.find((x) => x.slug === params.slug);
  if (!n) return { redirect: '/news' };
  const more = NEWS.filter((x) => x !== n).slice(0, 3);
  const v = await view(import.meta.url, 'news-item.html');
  return {
    title: n.title,
    body: v.render({
      ...n,
      img: `/img/3d/${n.img}.webp`,
      dateText: dmy(n.date),
      more: more.map((x) => ({ href: `/news/${x.slug}`, title: x.title, sub: `${x.tag}, ${dmy(x.date)}` }))
    })
  };
}
