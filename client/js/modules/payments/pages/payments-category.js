import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { feeNote, servicesWord } from '../payments-ui.js';

/** Поставщики одной категории каталога. */
export default async function page({ params, query }) {
  const [{ category, providers }, v] = await Promise.all([
    api.get(`/payments/catalog/${params.id}`, { city: query.city }),
    view(import.meta.url, 'payments-category.html')
  ]);
  return {
    title: category.name,
    body: v.render({
      name: category.name,
      count: `${providers.length} ${servicesWord(providers.length)}`,
      img: `/img/3d/${category.icon}.webp`,
      providers: providers.map((p) => ({
        href: `/payments/pay/${p.id}`,
        name: p.name,
        meta: `${p.requisite_label}${p.city ? ', ' + p.city : ''}${feeNote(p.fee_percent)}`
      }))
    })
  };
}
