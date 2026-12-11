import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { formatAmount, dmy, percent } from '../../../lib/format.js';

// Приписка к названию вклада по его состоянию - у действующего её нет.
const SUFFIX = { active: '', closed: ', закрыт по окончании срока' };

/** Карточка вклада клиента. */
export default async function page({ params }) {
  const [{ deposit, progress, daysLeft }, v] = await Promise.all([
    api.get(`/deposits/${params.id}`),
    view(import.meta.url, 'deposit.html')
  ]);
  const active = deposit.status === 'active';
  const title = `Вклад «${deposit.product_name}»`;
  return {
    title,
    body: v.render({
      title,
      suffix: SUFFIX[deposit.status] ?? ', закрыт досрочно',
      amount: formatAmount(active ? deposit.balance : deposit.amount),
      currency: deposit.currency,
      progress,
      progressText: active ? `Прошло ${progress}% срока, осталось ${daysLeft} дн.` : 'Срок завершён',
      rate: `${percent(deposit.rate_percent)}% годовых`,
      opened: dmy(deposit.opened_date),
      maturity: dmy(deposit.maturity_date),
      interest: `${formatAmount(deposit.interest_total)} ${deposit.currency}`,
      interestMode: deposit.capitalization ? 'прибавляются к вкладу' : 'выплачиваются на счёт',
      canClose: active && deposit.revocable,
      irrevocable: active && !deposit.revocable,
      closeHref: `/deposits/${deposit.id}/close`,
      payoutHead: deposit.capitalization ? 'Капитализация' : 'Выплата процентов',
      payoutText: deposit.capitalization
        ? 'Начисленные проценты прибавляются к сумме вклада.'
        : 'Проценты поступают на счёт выплаты.',
      endText: `${dmy(deposit.maturity_date)} сумма с процентами вернётся на счёт выплаты.`,
      statementHref: `/accounts/${deposit.account_id}/statement`
    })
  };
}
