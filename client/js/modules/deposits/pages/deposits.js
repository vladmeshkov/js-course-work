import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, dmy, percent } from '../../../lib/format.js';

/** Значки продуктов по очереди: стеклянный купол, сейф, рост, монеты, монета на подставке, часы. */
const ICONS = ['deposit', 'safe', 'coins-up', 'coins', 'coin-stand', 'hourglass'];

const STATUS_SUFFIX = { active: '', closed: ' (закрыт)', early_closed: ' (закрыт досрочно)' };

/** Каталог вкладов (открыт гостю) и вклады вошедшего клиента. */
export default async function page({ session }) {
  // оформление доступно гостю (через вход) и клиенту, сотруднику каталог показывается только для справки
  const staff = Boolean(session.user && session.user.roleCode !== 'client');
  const [{ products, mine }, v] = await Promise.all([api.get('/deposits'), view(import.meta.url, 'deposits.html')]);
  const byn = products.filter((p) => p.currency === 'BYN');
  const popular = byn.reduce((best, p) => (!best || p.rate_percent > best.rate_percent ? p : best), null)?.id;
  return {
    title: 'Вклады',
    body: v.render({
      facts: [
        { value: `до ${percent(Math.max(...products.map((p) => p.rate_percent)))}%`, label: 'годовых' },
        { value: 'от 100', label: 'BYN или USD' },
        { value: '0 BYN', label: 'за открытие' }
      ],
      mine: mine.map((d) => ({
        href: `/deposits/${d.id}`,
        title: `«${d.product_name}»${STATUS_SUFFIX[d.status] ?? ' (закрыт досрочно)'}`,
        sub: `до ${dmy(d.maturity_date)}, ${percent(d.rate_percent)}%`,
        amount: formatAmount(d.status === 'active' ? d.balance : d.amount),
        currency: d.currency
      })),
      offers: products.map((p, i) => ({
        href: staff ? null : `/deposits/new?product=${p.id}`,
        img: `/img/3d/${ICONS[i % ICONS.length]}.webp`,
        name: `«${p.name}»`,
        rate: `${percent(p.rate_percent)}%`,
        popular: p.id === popular,
        cta: 'Рассчитать доход →',
        points: [
          `Срок ${p.term_months} мес., от ${formatAmount(p.min_amount)} ${p.currency}`,
          p.capitalization ? 'Проценты прибавляются к вкладу' : 'Проценты выплачиваются на счёт',
          p.revocable ? 'Можно закрыть досрочно' : 'Досрочное закрытие невозможно'
        ]
      }))
    })
  };
}
