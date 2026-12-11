import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';

// ссылки на соседние страницы в боковой панели
const PAGES = [
  ['/info/tariffs', 'Тарифы', 'Обслуживание, переводы, конвертация'],
  ['/info/terms', 'Условия обслуживания', 'Права и обязанности сторон'],
  ['/info/privacy', 'Политика конфиденциальности', 'Какие данные мы храним'],
  ['/info/license', 'Лицензия Национального банка', 'Учебный проект'],
  ['/info/about', 'О банке', 'Кто мы и что умеем'],
  ['/info/help', 'Помощь', 'Ответы на частые вопросы']
];

/** Статические страницы /info/:slug и /forgot. Тексты приходят с сервера. */
export default async function page({ params }) {
  const [{ title, blocks }, v] = await Promise.all([
    api.get(`/info/${params.slug ?? 'forgot'}`),
    view(import.meta.url, 'info.html')
  ]);
  return {
    title,
    body: v.render({
      title,
      plain: Boolean(params.slug),
      blocks: blocks.map(([head, text]) => ({ head, text })),
      links: PAGES.filter(([href]) => href !== `/info/${params.slug}`).map(([href, text, sub]) => ({ href, text, sub }))
    })
  };
}
