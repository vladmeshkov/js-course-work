import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, dmy, percent } from '../../../lib/format.js';
import { isStaff } from '../../../lib/session.js';

/** Значки продуктов по очереди - процент, кошелёк, дом, календарь, ноутбук. */
const ICONS = ['percent', 'wallet', 'house', 'calendar', 'laptop'];

// статусы заявок в списке клиента; подписанные заявки уже видны как кредиты
const LABELS = {
  manual_review: 'на рассмотрении',
  approved: 'одобрена',
  rejected: 'отклонена',
  signed: 'договор подписан'
};

/** Каталог кредитов (открыт гостю), кредиты и заявки вошедшего клиента. */
export default async function page({ session }) {
  // оформление доступно гостю (через вход) и клиенту, сотруднику каталог показывается только для справки
  const staff = isStaff(session);
  const [{ products, loans, applications }, v] = await Promise.all([
    api.get('/loans'),
    view(import.meta.url, 'loans.html')
  ]);
  return {
    title: 'Кредиты',
    body: v.render({
      facts: [
        { value: `от ${percent(Math.min(...products.map((p) => p.rate_percent)))}%`, label: 'годовых' },
        {
          value: `до ${formatAmount(Math.max(...products.map((p) => p.max_amount))).replace(/,00$/, '')}`,
          label: 'BYN'
        },
        { value: `до ${Math.max(...products.map((p) => p.max_term))} мес.`, label: 'срок' }
      ],
      loans: loans.map((l) => ({
        href: `/loans/${l.id}`,
        title: `Договор № ${l.id}${l.status === 'active' ? '' : ' (погашен)'}`,
        sub:
          l.status === 'active' && l.next_due ? `следующий платёж ${dmy(l.next_due)}` : `${percent(l.rate_percent)}%`,
        amount: formatAmount(l.principal_balance),
        currency: 'BYN'
      })),
      applications: applications
        .filter((a) => a.status !== 'signed')
        .map((a) => ({
          href: `/loans/applications/${a.id}`,
          title: `Заявка № ${a.id}, ${a.product_name}`,
          sub: LABELS[a.status],
          amount: formatAmount(a.amount),
          currency: 'BYN'
        })),
      offers: products.map((p, i) => ({
        href: staff ? null : `/loans/new?product=${p.id}`,
        img: `/img/3d/${ICONS[i % ICONS.length]}.webp`,
        name: p.name,
        rate: `${percent(p.rate_percent)}%`,
        // метка «Популярный» у первого продукта каталога
        popular: i === 0,
        cta: 'Рассчитать платёж →',
        points: [
          `От ${formatAmount(p.min_amount)} до ${formatAmount(p.max_amount)} BYN`,
          `Срок от ${p.min_term} до ${p.max_term} мес.`,
          'Аннуитетные или дифференцированные платежи',
          'Досрочное погашение без комиссии'
        ]
      }))
    })
  };
}
