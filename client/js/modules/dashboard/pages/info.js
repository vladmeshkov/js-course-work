import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { crumbs } from '../../../lib/ui.js';
import { asideCard } from '../../../lib/aside.js';

const PAGES = [
  ['/info/tariffs', 'Тарифы', 'Обслуживание, переводы, конвертация'],
  ['/info/terms', 'Условия обслуживания', 'Права и обязанности сторон'],
  ['/info/privacy', 'Политика конфиденциальности', 'Какие данные мы храним'],
  ['/info/license', 'Лицензия Национального банка', 'Учебный проект'],
  ['/info/about', 'О банке', 'Кто мы и что умеем'],
  ['/info/help', 'Помощь', 'Ответы на частые вопросы']
];

/** Статические страницы: /info/privacy, /info/terms, /info/tariffs, /info/license и /forgot. */
export default async function page({ params }) {
  const { title, blocks } = await api.get(`/info/${params.slug ?? 'forgot'}`);
  return {
    title,
    body: html`${crumbs([['Главная', '/'], title])}
<div class="with-aside">
<section class="tile info">
  ${params.slug ? html`<h1>${title}</h1>` : html`<h1 class="h-ico"><img src="/img/3d/key.webp" alt="" width="64" height="64">${title}</h1>`}
  ${blocks.map((b) => html`<h2>${b[0]}</h2><p>${b[1]}</p>`)}
</section>
${asideCard({
  heading: 'Полезные разделы',
  links: PAGES.filter(([href]) => href !== `/info/${params.slug}`),
  tips: [['phone', 'Телефон 147', 'Круглосуточно, звонок по Беларуси бесплатный.']]
})}
</div>`
  };
}
