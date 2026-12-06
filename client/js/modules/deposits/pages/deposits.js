import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { crumbs } from '../../../lib/ui.js';
import { catalogHero, offerCard, trustStrip } from '../../../lib/catalog.js';
import { icon } from '../../../lib/icons.js';
import { formatAmount, dmy, percent } from '../../../lib/format.js';

/** Значки продуктов по очереди: стеклянный купол, сейф, рост, монеты, монета на подставке, часы. */
const ICONS = ['deposit', 'safe', 'coins-up', 'coins', 'coin-stand', 'hourglass'];

const STATUS_SUFFIX = { active: '', closed: ' (закрыт)', early_closed: ' (закрыт досрочно)' };

/** Каталог вкладов (открыт гостю) и вклады вошедшего клиента. */
export default async function page({ session }) {
  // оформление доступно гостю (через вход) и клиенту, сотруднику каталог показывается только для справки
  const staff = Boolean(session.user && session.user.roleCode !== 'client');
  const { products, mine } = await api.get('/deposits');
  const byn = products.filter((p) => p.currency === 'BYN');
  const popular = byn.reduce((best, p) => (!best || p.rate_percent > best.rate_percent ? p : best), null)?.id;
  return {
    title: 'Вклады',
    body: html`${crumbs([['Главная', '/'], 'Вклады'])}
${catalogHero({
  title: 'Вклады',
  lead: 'Откройте вклад онлайн за пару минут и смотрите, как растут сбережения. Доход считается каждый день.',
  img: 'deposit',
  facts: [
    [`до ${percent(Math.max(...products.map((p) => p.rate_percent)))}%`, 'годовых'],
    ['от 100', 'BYN или USD'],
    ['0 BYN', 'за открытие']
  ]
})}
${
  mine.length
    ? html`<section class="tile">
  <h2 class="mb10">Мои вклады</h2>
  ${mine.map(
    (d) => html`<a class="account account--row" href="/deposits/${d.id}">
      <span class="op-ico">${icon('coins')}</span>
      <div class="account__main">
        <div class="account__title">«${d.product_name}»${STATUS_SUFFIX[d.status] ?? ' (закрыт досрочно)'}</div>
        <div class="account__iban">до ${dmy(d.maturity_date)}, ${percent(d.rate_percent)}%</div>
      </div>
      <div class="amount">${formatAmount(d.status === 'active' ? d.balance : d.amount)} <small>${d.currency}</small></div>
    </a>`
  )}
</section>`
    : ''
}
<section class="offers">
  ${products.map((p, i) =>
    offerCard({
      href: staff ? null : `/deposits/new?product=${p.id}`,
      img: ICONS[i % ICONS.length],
      name: `«${p.name}»`,
      rate: `${percent(p.rate_percent)}%`,
      popular: p.id === popular,
      cta: 'Рассчитать доход',
      points: [
        `Срок ${p.term_months} мес., от ${formatAmount(p.min_amount)} ${p.currency}`,
        p.capitalization ? 'Проценты прибавляются к вкладу' : 'Проценты выплачиваются на счёт',
        p.revocable ? 'Можно закрыть досрочно' : 'Досрочное закрытие невозможно'
      ]
    })
  )}
</section>
${trustStrip([
  ['safe', 'Ваши средства под защитой', 'Вклады физических лиц гарантируются в полном объёме'],
  ['receipt', 'Прозрачные условия', 'Ставка фиксируется в договоре и не меняется до конца срока'],
  ['phone', 'Всё онлайн', 'Открытие, пополнение и закрытие в интернет-банке']
])}`
  };
}
