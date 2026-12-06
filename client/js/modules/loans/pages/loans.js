import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { crumbs } from '../../../lib/ui.js';
import { catalogHero, offerCard, trustStrip } from '../../../lib/catalog.js';
import { icon } from '../../../lib/icons.js';
import { formatAmount, dmy, percent } from '../../../lib/format.js';

/** Значки продуктов по очереди: процент, кошелёк, дом, календарь, ноутбук. */
const ICONS = ['percent', 'wallet', 'house', 'calendar', 'laptop'];

const LABELS = {
  manual_review: 'на рассмотрении',
  approved: 'одобрена',
  rejected: 'отклонена',
  signed: 'договор подписан'
};

/** Каталог кредитов (открыт гостю), кредиты и заявки вошедшего клиента. */
export default async function page({ session }) {
  // оформление доступно гостю (через вход) и клиенту, сотруднику каталог показывается только для справки
  const staff = Boolean(session.user && session.user.roleCode !== 'client');
  const { products, loans, applications } = await api.get('/loans');
  const open = applications.filter((a) => a.status !== 'signed');
  return {
    title: 'Кредиты',
    body: html`${crumbs([['Главная', '/'], 'Кредиты'])}
${catalogHero({
  title: 'Кредиты',
  lead: 'Рассчитайте платёж, подайте заявку онлайн и получите решение. Деньги поступают на ваш счёт сразу после подписания договора.',
  img: 'percent',
  facts: [
    [`от ${percent(Math.min(...products.map((p) => p.rate_percent)))}%`, 'годовых'],
    [`до ${formatAmount(Math.max(...products.map((p) => p.max_amount))).replace(/,00$/, '')}`, 'BYN'],
    [`до ${Math.max(...products.map((p) => p.max_term))} мес.`, 'срок']
  ]
})}
${
  loans.length
    ? html`<section class="tile">
  <h2 class="mb10">Мои кредиты</h2>
  ${loans.map(
    (l) => html`<a class="account account--row" href="/loans/${l.id}">
      <span class="op-ico">${icon('percent')}</span>
      <div class="account__main"><div class="account__title">Договор № ${l.id}${l.status === 'active' ? '' : ' (погашен)'}</div>
        <div class="account__iban">${l.status === 'active' && l.next_due ? `следующий платёж ${dmy(l.next_due)}` : `${percent(l.rate_percent)}%`}</div></div>
      <div class="amount">${formatAmount(l.principal_balance)} <small>BYN</small></div>
    </a>`
  )}
</section>`
    : ''
}
${
  open.length
    ? html`<section class="tile">
  <h2 class="mb10">Мои заявки</h2>
  ${open.map(
    (a) => html`<a class="account account--row" href="/loans/applications/${a.id}">
      <span class="op-ico">${icon('receipt')}</span>
      <div class="account__main"><div class="account__title">Заявка № ${a.id}, ${a.product_name}</div><div class="account__iban">${LABELS[a.status]}</div></div>
      <div class="amount">${formatAmount(a.amount)} <small>BYN</small></div>
    </a>`
  )}
</section>`
    : ''
}
<section class="offers">
  ${products.map((p, i) =>
    offerCard({
      href: staff ? null : `/loans/new?product=${p.id}`,
      img: ICONS[i % ICONS.length],
      name: p.name,
      rate: `${percent(p.rate_percent)}%`,
      popular: i === 0,
      cta: 'Рассчитать платёж',
      points: [
        `От ${formatAmount(p.min_amount)} до ${formatAmount(p.max_amount)} BYN`,
        `Срок от ${p.min_term} до ${p.max_term} мес.`,
        'Аннуитетные или дифференцированные платежи',
        'Досрочное погашение без комиссии'
      ]
    })
  )}
</section>
${trustStrip([
  ['check', 'Решение онлайн', 'Заявку оценивает скоринговая модель, сложные случаи смотрит специалист'],
  ['receipt', 'Прозрачные условия', 'Полная стоимость кредита и график платежей до подписания'],
  ['card', 'Без визита в банк', 'Договор подписывается кодом из письма']
])}`
  };
}
