import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { percent } from '../../../lib/format.js';
import { loadRatesBlock, mountConverter } from '../../../lib/rates-block.js';
import { NEWS } from '../../news/news-data.js';
import { loadNewsCard } from '../../news/news-ui.js';

/** Главная для гостя. Вошедший пользователь сразу попадает в свой кабинет. */
export default async function page({ session }) {
  if (session.user) return { redirect: session.user.roleCode === 'client' ? '/cabinet' : '/workplace' };
  const [{ maxDepositRate, minLoanRate, rates }, v, ratesBlock, card] = await Promise.all([
    api.get('/home'),
    view(import.meta.url, 'home.html'),
    loadRatesBlock(),
    loadNewsCard()
  ]);
  return {
    title: 'ТалерБанк',
    body: v.render({
      maxRate: percent(maxDepositRate),
      minRate: percent(minLoanRate),
      rates: ratesBlock(rates),
      news: NEWS.slice(0, 3).map(card)
    }),
    mount: mountConverter
  };
}
