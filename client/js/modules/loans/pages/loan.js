import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, parseAmount, dmy, percent } from '../../../lib/format.js';

const STATUS_NAMES = { planned: 'ожидается', paid: 'оплачен', overdue: 'просрочен' };
// полная сумма строки графика - долг, проценты и пеня
const payment = (r) => r.principal + r.interest + r.penalty;

/** Договор кредита - остаток, досрочное погашение (частичное и полное), ближайшие платежи и график. */
export default async function page({ params, navigate }) {
  const [{ loan, schedule, dpd, next, quote }, v] = await Promise.all([
    api.get(`/loans/${params.id}`),
    view(import.meta.url, 'loan.html')
  ]);
  const active = loan.status === 'active';
  const paidPct = Math.round(((loan.amount - loan.principal_balance) / loan.amount) * 100);
  const upcoming = schedule.filter((r) => r.status !== 'paid').slice(0, 3);
  // Платёж, который станет следующим после оплаты ближайшего.
  const after = upcoming[1] ?? null;
  // Столбец пени показываем, только если она начислялась.
  const withPenalty = schedule.some((r) => r.penalty > 0);
  const row = (r) => ({
    date: dmy(r.due_date),
    principal: formatAmount(r.principal),
    interest: formatAmount(r.interest),
    penalty: r.penalty ? formatAmount(r.penalty) : '',
    total: formatAmount(payment(r))
  });
  return {
    title: `Кредит № ${loan.id}`,
    body: v.render({
      contract: `Договор № ${loan.id}`,
      heading: `Остаток долга, договор № ${loan.id}${active ? '' : ' (погашен)'}`,
      balance: formatAmount(loan.principal_balance),
      paidPct,
      paidText: `Погашено ${paidPct}% от ${formatAmount(loan.amount)} BYN`,
      issued: `${formatAmount(loan.amount)} BYN`,
      rate: `${percent(loan.rate_percent)}% годовых`,
      nextText: next ? `${dmy(next.due_date)}, ${formatAmount(payment(next))} BYN` : '–',
      dpd: dpd > 0,
      dpdText: `${dpd} дн.`,
      active,
      next: next && row(next),
      after: after && dmy(after.due_date),
      // У погашенного кредита расчёта полного погашения нет.
      quote: quote && {
        principal: formatAmount(quote.principal),
        interest: formatAmount(quote.interest),
        penalty: quote.penalty > 0 && formatAmount(quote.penalty),
        refund: quote.refund > 0 && `−${formatAmount(quote.refund)}`,
        total: formatAmount(quote.total)
      },
      upcoming: upcoming.map((r) => ({
        ...row(r),
        parts: `долг ${formatAmount(r.principal)}, проценты ${formatAmount(r.interest)}`
      })),
      withPenalty,
      schedule: schedule.map((r) => ({
        ...row(r),
        no: r.no,
        overdue: r.status === 'overdue',
        paid: r.status === 'paid',
        status: STATUS_NAMES[r.status]
      }))
    }),
    mount(root) {
      const partial = root.querySelector('#repay-partial');
      const full = root.querySelector('#repay-full');
      if (!partial || !full) return;

      const tabs = root.querySelectorAll('[data-repay-tab]');
      const panels = root.querySelectorAll('[data-repay-panel]');
      tabs.forEach((tab) =>
        tab.addEventListener('click', () => {
          panels.forEach((p) => {
            p.hidden = p.dataset.repayPanel !== tab.dataset.repayTab;
          });
          tabs.forEach((x) => x.setAttribute('aria-selected', String(x === tab)));
        })
      );

      const input = partial.querySelector('.repay__amount');
      const msg = root.querySelector('#repay-msg');
      const effect = root.querySelector('#repay-effect');
      const balance = loan.principal_balance;
      // Подсказка под суммой досрочного платежа - что останется должен клиент или что не так с суммой.
      const hint = (text) => {
        const minor = parseAmount(text);
        if (!text) return 'Введите сумму досрочного платежа.';
        if (minor === null || minor <= 0) return 'Введите сумму, например 500,00.';
        if (minor >= balance) return 'Сумма не меньше остатка долга. Выберите «Полностью».';
        return `Остаток долга после платежа: ${formatAmount(balance - minor)} BYN.`;
      };
      const EFFECT = {
        term: 'Платёж по графику останется прежним, срок сократится.',
        payment: 'Срок останется прежним, ежемесячный платёж станет меньше.'
      };
      // подсказка под суммой и что изменится - срок или платёж
      function update() {
        msg.textContent = hint(input.value);
        const mode = partial.querySelector('input[name="mode"]:checked').value;
        effect.textContent = mode === 'term' ? EFFECT.term : EFFECT.payment;
      }
      input.addEventListener('input', update);
      partial.addEventListener('change', update);
      update();

      bindForm(partial, async (data) => {
        await api.post(`/loans/${loan.id}/repay-partial`, data);
        flash('success', 'Досрочный платёж принят, график пересчитан');
        await navigate(`/loans/${loan.id}`, { replace: true });
      });
      bindForm(root.querySelector('#repay-next'), async () => {
        const result = await api.post(`/loans/${loan.id}/pay-next`);
        flash(
          'success',
          result.closed ? 'Платёж внесён, кредит погашен' : `Платёж внесён. Следующий платёж ${dmy(result.next)}`
        );
        await navigate(result.closed ? '/loans' : `/loans/${loan.id}`, { replace: true });
      });
      bindForm(full, async () => {
        await api.post(`/loans/${loan.id}/repay-full`);
        flash('success', 'Кредит полностью погашен');
        await navigate('/loans');
      });
    }
  };
}
