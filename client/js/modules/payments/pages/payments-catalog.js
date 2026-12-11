import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount } from '../../../lib/format.js';
import { servicesWord } from '../payments-ui.js';

/** Каталог платежей - поиск по поставщикам, категории, популярные услуги и шаблоны клиента. */
export default async function page({ query, navigate }) {
  const [{ categories, found, q, popular, templates, autopayments }, v] = await Promise.all([
    api.get('/payments/catalog', { q: query.q, city: query.city }),
    view(import.meta.url, 'payments-catalog.html')
  ]);
  return {
    title: 'Каталог платежей',
    body: v.render({
      q,
      found: found.map((p) => ({ href: `/payments/pay/${p.id}`, name: p.name, category: p.category_name })),
      categories: categories.map((c, i) => ({
        cls: `cat-tile cat-tile--${i + 1}`,
        href: `/payments/catalog/${c.id}`,
        name: c.name,
        hint: `${c.count} ${servicesWord(c.count)}`,
        img: `/img/3d/${c.icon}.webp`
      })),
      popular: popular.map((p) => ({ href: `/payments/pay/${p.id}`, name: p.name })),
      templates: templates.map((t) => {
        const auto = autopayments.find((a) => a.template_id === t.id);
        return {
          href: `/payments/pay/${t.provider_id}?template=${t.id}`,
          name: t.name,
          meta: `${t.requisite_label} ${t.requisite}${auto ? ', автоплатёж каждое ' + auto.day_of_month + '-е число' : ''}`,
          amount: t.amount ? formatAmount(t.amount) + ' BYN' : ''
        };
      })
    }),
    mount(root) {
      root.querySelector('#search-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const text = root.querySelector('#find').value.trim();
        navigate(text ? `/payments/catalog?q=${encodeURIComponent(text)}` : '/payments/catalog');
      });
    }
  };
}
