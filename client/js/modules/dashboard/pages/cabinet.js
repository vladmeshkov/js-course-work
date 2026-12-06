import { html } from '../../../lib/html.js';
import { icon, opIcon } from '../../../lib/icons.js';
import { flag } from '../../../lib/flags.js';
import { api } from '../../../lib/api.js';
import { formatAmount, formatIban, dmy, percent } from '../../../lib/format.js';
import { documentLabel } from '../../../lib/labels.js';

const KIND_ICON = { current: 'wallet', savings: 'safe', deposit: 'coins', loan: 'percent' };

export default async function page() {
  const d = await api.get('/cabinet');
  const { client } = d;
  if (client && client.kyc_status !== 'verified') {
    return {
      title: 'Главная',
      body: html`<h1>Здравствуйте, ${client.first_name}</h1>
  <div class="alert alert--info" role="status">
    ${
      client.kyc_status === 'rejected'
        ? `Заявка отклонена${client.kyc_comment ? ': ' + client.kyc_comment : ''}. Обратитесь в отделение банка.`
        : 'Ваша заявка на проверке. Счёт откроется после подтверждения анкеты сотрудником банка.'
    }
  </div>`
    };
  }
  const {
    accounts,
    totalByn,
    nextPayment,
    cards,
    deposits,
    loans,
    operations,
    rates,
    maxDepositRate,
    minLoanRate,
    cardLast4
  } = d;
  const [whole, cents] = formatAmount(totalByn).split(',');
  return {
    title: 'Главная',
    body: html`<section class="overview">
  <div class="overview__main">
    <h1 class="overview__hello heading-plain">Здравствуйте, ${client.first_name}. Всего на счетах</h1>
    <div class="balance-xl"><span data-count="${Math.trunc(totalByn / 100)}">${whole}</span><span class="balance-xl__cents">,${cents}</span> <span class="balance-xl__unit">BYN</span></div>
    <div class="actions mt10">
      <a class="btn" href="/transfers/new">Перевести</a>
      <a class="btn btn--ghost" href="/payments/catalog">Оплатить услугу</a>
      <a class="btn btn--ghost" href="/accounts/topup">Пополнить</a>
    </div>
    ${nextPayment ? html`<a class="overview__note${nextPayment.overdue ? ' text-bad' : ''}" href="/loans">${nextPayment.overdue ? 'Просроченный платёж по кредиту' : 'Платёж по кредиту'} ${formatAmount(nextPayment.total)} BYN до ${dmy(nextPayment.dueDate)}</a>` : ''}
  </div>
  <div class="tile overview__accounts">
    ${accounts.map(
      (a) => html`<a class="account account--row" href="/accounts/${a.id}">
        <span class="op-ico">${icon(KIND_ICON[a.kind] ?? 'wallet')}</span>
        <span class="account__main"><span class="account__title">${a.title}</span><span class="account__iban">${formatIban(a.iban)}</span></span>
        <span class="amount">${formatAmount(a.balance)} <small>${a.currency}</small>${a.held > 0 ? html`<small class="amount__held">доступно ${formatAmount(a.balance - a.held)}</small>` : ''}</span>
      </a>`
    )}
    ${accounts.length ? '' : html`<p class="muted m0">Счетов пока нет.</p>`}
  </div>
</section>

<section class="quad">
  <a class="quad__tile quad__cards" href="/cards">
    <h2>Платёжные карты</h2>
    <p>${cards ? `Активных карт: ${cards}. Лимиты и блокировка в один клик.` : 'Выпустите виртуальную карту за минуту.'}</p>
    <span class="quad__card" aria-hidden="true"><span class="quad__card-bank">ТалерБанк</span><span class="quad__card-chip"></span><span class="quad__card-num">${cardLast4 ? `•••• •••• •••• ${cardLast4}` : '•••• •••• •••• ••••'}</span></span>
  </a>
  <a class="quad__tile quad__deposits" href="/deposits">
    <h2>Вклады</h2>
    <p>${deposits.count ? `Открыто вкладов: ${deposits.count}, на них ${formatAmount(deposits.total)} BYN.` : `Откройте вклад в рублях или валюте. До ${percent(maxDepositRate)}% годовых.`}</p>
    <img class="quad__coin" src="/img/3d/deposit.webp" alt="" width="260" height="299">
  </a>
  <a class="quad__tile quad__loans" href="/loans">
    <h2>Кредиты</h2>
    <p>${loans.count ? `Остаток долга ${formatAmount(loans.debt)} BYN.${nextPayment ? ` Платёж до ${dmy(nextPayment.dueDate)}.` : ''}` : 'Рассчитайте платёж и подайте заявку онлайн.'}</p>
    ${loans.count ? html`<img class="quad__coin" src="/img/3d/percent.webp" alt="" width="240" height="240">` : html`<span class="quad__rate" aria-hidden="true">от ${percent(minLoanRate)}%</span>`}
  </a>
  <a class="quad__tile quad__pay" href="/payments">
    <h2>Платежи и переводы</h2>
    <p>Коммунальные услуги, связь, налоги и переводы клиентам банка.</p>
    <img class="quad__coin quad__coin--pay" src="/img/3d/phone-wifi.webp" alt="" width="220" height="221">
  </a>
</section>

<section class="split split--cab">
  <div class="tile">
    <div class="between"><h2>Последние операции</h2><a class="link" href="${accounts[0] ? `/accounts/${accounts[0].id}/statement` : '/accounts'}">Выписка</a></div>
    ${operations.length ? '' : html`<p class="muted">Операций пока нет. Пополните счёт в отделении или переведите деньги.</p>`}
    ${operations.map(
      (o) => html`<div class="op op--icon">
        ${opIcon(o.type, o.description, o.signed > 0)}
        <div class="op__main"><div class="op__title">${o.description || documentLabel(o.type)}</div><div class="op__meta">${dmy(o.bank_date)}</div></div>
        <div class="op__sum${o.signed > 0 ? ' text-good' : ''}">${o.signed > 0 ? '+' : ''}${formatAmount(o.signed)} ${o.currency}</div>
      </div>`
    )}
  </div>
  <div class="tile">
    <div class="between"><h2>Курсы Нацбанка</h2><a class="link" href="/rates">Конвертер</a></div>
    ${rates.map((r) => html`<div class="op op--icon"><span class="op__flag">${flag(r.currency, 34, { round: true })}</span><div class="op__main op__title">${r.currency}${r.scale > 1 ? html` <span class="muted2">за ${r.scale}</span>` : ''}</div><div class="op__sum">${String(r.rate).replace('.', ',')} BYN</div></div>`)}
  </div>
</section>`
  };
}
