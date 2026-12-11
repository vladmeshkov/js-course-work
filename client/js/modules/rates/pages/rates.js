import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { loadRatesBlock, mountConverter } from '../../../lib/rates-block.js';
import { isStaff } from '../../../lib/session.js';

/** Курсы валют и конвертер. Сотрудник видит конвертер без кнопки «Обменять». */
export default async function page({ session }) {
  const staff = isStaff(session);
  const [{ rates }, v, ratesBlock] = await Promise.all([
    api.get('/rates'),
    view(import.meta.url, 'rates.html'),
    loadRatesBlock()
  ]);
  return {
    title: 'Курсы валют',
    body: v.render({ block: ratesBlock(rates, { exchange: !staff }) }),
    mount: mountConverter
  };
}
