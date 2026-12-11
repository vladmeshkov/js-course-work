import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount } from '../../../lib/format.js';
import { accountOptions } from '../../../lib/account-ui.js';
import { headData, loadXfer } from '../xfer-ui.js';

/** Перевод клиенту банка по IBAN или между своими счетами (вид берётся из ?kind=). */
export default async function page({ query, navigate, refreshSession }) {
  const [{ kind, accounts, fromAccountId }, v, xv] = await Promise.all([
    api.get('/transfers/new', { kind: query.kind, from: query.from }),
    view(import.meta.url, 'transfer-new.html'),
    loadXfer()
  ]);
  const own = kind === 'own';
  const fromAccount = accounts.find((a) => String(a.id) === String(fromAccountId)) ?? accounts[0];
  const current = fromAccount?.currency ?? 'BYN';
  return {
    title: 'Перевод',
    body: v.render({
      head: xv.part(
        'head',
        headData(
          own ? 'own' : 'client',
          own ? 'Между своими счетами' : 'Перевод клиенту банка',
          own
            ? ['Мгновенно', 'Конвертация по курсу банка', 'Без комиссии']
            : ['По номеру счёта IBAN', 'Без комиссии внутри банка', 'Подтверждение кодом']
        )
      ),
      kind,
      own,
      fromAccounts: accountOptions(accounts, fromAccountId, { withCurrency: true }),
      toAccounts: own
        ? accountOptions(accounts, null, {
            withCurrency: true,
            // перевести на тот же счёт, с которого списываем, нельзя
            skip: fromAccountId ?? accounts.find((a) => a.status !== 'frozen')?.id
          })
        : [],
      currency: current,
      note: own
        ? 'Между своими счетами деньги переводятся сразу, без комиссии и без кода. При разных валютах действует курс банка на момент перевода.'
        : 'Комиссия и лимит показаны на следующем шаге. Крупный перевод подтверждается одноразовым кодом. Если зачисление не удастся, деньги останутся на вашем счёте.'
    }),
    mount(root) {
      // Рядом с суммой показываем валюту выбранного счёта списания.
      const select = root.querySelector('#fromAccountId');
      const cur = root.querySelector('#xfer-cur');
      // подпись валюты рядом с суммой берём от выбранного счёта
      const sync = () => {
        const option = select?.options[select.selectedIndex];
        if (option?.dataset.currency) cur.textContent = option.dataset.currency;
      };
      select?.addEventListener('change', sync);
      sync();

      // Перевод между своими счетами в разных валютах - подсказываем, сколько придёт по курсу банка.
      // ask - номер запроса. Ответ на устаревший запрос (пользователь уже печатает дальше) выбрасываем.
      const preview = root.querySelector('#own-preview');
      const target = root.querySelector('#toAccountId');
      const amount = root.querySelector('#amount');
      let ask = 0;
      // предварительный расчёт с курсом и комиссией
      const update = async () => {
        if (!preview) return;
        const from = select.options[select.selectedIndex]?.dataset.currency;
        const to = target.options[target.selectedIndex]?.dataset.currency;
        const n = ++ask;
        const exchange = from && to && from !== to;
        if (!exchange) {
          preview.textContent = 'Если валюты разные, сумма пересчитается по курсу банка.';
          return;
        }
        if (!amount.value.trim()) {
          preview.textContent = `Сумма пересчитается из ${from} в ${to} по курсу банка.`;
          return;
        }
        const r = await api.get('/rates/convert', { from, to, amount: amount.value }).catch(() => null);
        if (n !== ask) return;
        preview.textContent = r?.ok
          ? `Зачислится ${formatAmount(r.result)} ${to} по курсу банка`
          : 'Введите сумму, например 150,50';
      };
      if (preview)
        [select, target, amount].forEach((el) => el.addEventListener(el === amount ? 'input' : 'change', update));

      bindForm(root.querySelector('#transfer-form'), async (data) => {
        const result = await api.post('/transfers', data);
        await refreshSession();
        if (result.review) {
          flash(
            'info',
            'Перевод принят и находится на проверке в банке. Мы сообщим о результате, деньги на счёте зарезервированы.'
          );
          return navigate(`/accounts/${result.fromAccountId}`);
        }
        if (result.executed) {
          flash('success', 'Перевод выполнен');
          return navigate(`/accounts/${result.fromAccountId}`);
        }
        if (result.sentTo) flash('info', `Код подтверждения отправлен на почту ${result.sentTo}`);
        return navigate(`/transfers/${result.id}/confirm`);
      });
    }
  };
}
