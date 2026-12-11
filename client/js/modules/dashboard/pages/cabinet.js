import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { iconRef, opIconOf } from '../../../lib/icons.js';
import { flagOf } from '../../../lib/flags.js';
import { formatAmount, formatIban, dmy, percent, decimalComma } from '../../../lib/format.js';
import { documentLabel } from '../../../lib/labels.js';

const KIND_ICON = { current: 'wallet', savings: 'safe', deposit: 'coins', loan: 'percent' };

/** Текст плашки о платеже по кредиту. */
const paymentText = (p) =>
  `${p.overdue ? 'Просроченный платёж по кредиту' : 'Платёж по кредиту'} ${formatAmount(p.total)} BYN до ${dmy(p.dueDate)}`;

/** Главная клиента. Пока анкету не подтвердил сотрудник, вместо кабинета показывается плашка ожидания. */
export default async function page() {
  const [d, v] = await Promise.all([api.get('/cabinet'), view(import.meta.url, 'cabinet.html')]);
  const { client } = d;
  if (client && client.kyc_status !== 'verified') {
    return {
      title: 'Главная',
      body: v.part('pending', {
        name: client.first_name,
        message:
          client.kyc_status === 'rejected'
            ? `Заявка отклонена${client.kyc_comment ? ': ' + client.kyc_comment : ''}. Обратитесь в отделение банка.`
            : 'Ваша заявка на проверке. Счёт откроется после подтверждения анкеты сотрудником банка.'
      })
    };
  }
  const { accounts, totalByn, nextPayment, cards, deposits, loans, operations, rates } = d;
  const [whole, cents] = formatAmount(totalByn).split(',');
  return {
    title: 'Главная',
    body: v.render({
      name: client.first_name,
      // счётчик на экране докручивает целые рубли, копейки стоят рядом
      count: Math.trunc(totalByn / 100),
      whole,
      cents: `,${cents}`,
      payment: nextPayment && { overdue: nextPayment.overdue, text: paymentText(nextPayment) },
      accounts: accounts.map((a) => ({
        href: `/accounts/${a.id}`,
        icon: iconRef(KIND_ICON[a.kind] ?? 'wallet'),
        title: a.title,
        iban: formatIban(a.iban),
        balance: formatAmount(a.balance),
        currency: a.currency,
        available: a.held > 0 ? `доступно ${formatAmount(a.balance - a.held)}` : ''
      })),
      cardsText: cards
        ? `Активных карт: ${cards}. Лимиты и блокировка в один клик.`
        : 'Выпустите виртуальную карту за минуту.',
      cardNum: d.cardLast4 ? `•••• •••• •••• ${d.cardLast4}` : '•••• •••• •••• ••••',
      depositsText: deposits.count
        ? `Открыто вкладов: ${deposits.count}, на них ${formatAmount(deposits.total)} BYN.`
        : `Откройте вклад в рублях или валюте. До ${percent(d.maxDepositRate)}% годовых.`,
      hasLoans: loans.count > 0,
      loansText: loans.count
        ? `Остаток долга ${formatAmount(loans.debt)} BYN.${nextPayment ? ` Платёж до ${dmy(nextPayment.dueDate)}.` : ''}`
        : 'Рассчитайте платёж и подайте заявку онлайн.',
      loanRate: `от ${percent(d.minLoanRate)}%`,
      statementHref: accounts[0] ? `/accounts/${accounts[0].id}/statement` : '/accounts',
      operations: operations.map((o) => ({
        op: opIconOf(o.type, o.description, o.signed > 0),
        title: o.description || documentLabel(o.type),
        date: dmy(o.bank_date),
        incoming: o.signed > 0,
        sum: `${o.signed > 0 ? '+' : ''}${formatAmount(o.signed)} ${o.currency}`
      })),
      rates: rates.map((r) => ({
        flag: flagOf(r.currency, { round: true }),
        currency: r.currency,
        scaleText: r.scale > 1 ? `за ${r.scale}` : '',
        rateText: `${decimalComma(r.rate)} BYN`
      }))
    })
  };
}
