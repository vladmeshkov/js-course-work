import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, crumbs, errorSlot, flash, formError } from '../../../lib/ui.js';
import { formatAmount } from '../../../lib/format.js';
import { accountOptions } from '../../payments/payments-ui.js';
import { xferHead } from '../xfer-ui.js';

export default async function page({ query, navigate, refreshSession }) {
  const { kind, accounts, fromAccountId } = await api.get('/transfers/new', { kind: query.kind, from: query.from });
  const own = kind === 'own';
  const current = (accounts.find((a) => String(a.id) === String(fromAccountId)) || accounts[0] || {}).currency || 'BYN';
  return {
    title: 'Перевод',
    body: html`${crumbs([['Главная', '/cabinet'], ['Платежи и переводы', '/payments'], 'Перевод'])}
${xferHead(
  own ? 'own' : 'client',
  own ? 'Между своими счетами' : 'Перевод клиенту банка',
  own
    ? ['Мгновенно', 'Конвертация по курсу банка', 'Без комиссии']
    : ['По номеру счёта IBAN', 'Без комиссии внутри банка', 'Подтверждение кодом']
)}
<section class="tile xfer">
<form class="xfer__form" id="transfer-form" novalidate>
  <input type="hidden" name="kind" value="${kind}">
  ${formError()}
  <div class="xfer__pair">
    <div class="xfer__side">
      <div><h2 class="xfer__h heading-plain"><span class="xfer__n">1</span>Со счёта</h2><div class="muted2">ТалерБанк</div></div>
      <div class="xfer__box">
        <label for="fromAccountId">Счёт списания</label>
        <select id="fromAccountId" name="fromAccountId">${accountOptions(accounts, fromAccountId, { withCurrency: true })}</select>
      </div>
      ${errorSlot('fromAccountId')}
    </div>
    <div class="xfer__side">
      ${
        own
          ? html`
        <div><h2 class="xfer__h heading-plain"><span class="xfer__n">2</span>На счёт</h2><div class="muted2">Свой счёт в ТалерБанке</div></div>
        <div class="xfer__box">
          <label for="toAccountId">Счёт зачисления</label>
          <select id="toAccountId" name="toAccountId">${accountOptions(accounts, null, { withCurrency: true, skip: fromAccountId ?? accounts.find((a) => a.status !== 'frozen')?.id })}</select>
        </div>
        ${errorSlot('toAccountId')}
        <div class="xfer__hint" id="own-preview" aria-live="polite">Если валюты разные, сумма пересчитается по курсу банка.</div>`
          : html`
        <div><h2 class="xfer__h heading-plain"><span class="xfer__n">2</span>На счёт</h2><div class="muted2">Клиента ТалерБанка</div></div>
        <div class="xfer__box">
          <label for="toIban">Номер счёта (IBAN)</label>
          <input id="toIban" name="toIban" autocomplete="off" placeholder="BY00 TLRB 2400 0000 0000 0000 0001">
        </div>
        ${errorSlot('toIban')}`
      }
    </div>
  </div>
  <div class="xfer__row">
    <div class="xfer__box xfer__box--sum">
      <label for="amount">Сумма (в валюте счёта списания)</label>
      <input id="amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="0,00">
    </div>
    <div class="xfer__box xfer__box--cur"><div class="xfer__curlabel">Валюта</div><div class="xfer__curval" id="xfer-cur">${current}</div></div>
    <div class="xfer__box xfer__box--comment">
      <label for="comment">Назначение платежа</label>
      <input id="comment" name="comment" maxlength="140">
    </div>
  </div>
  ${errorSlot('amount')}
  <div class="xfer__foot">
    <p class="xfer__note">${
      own
        ? 'Между своими счетами деньги переводятся сразу, без комиссии и без кода. При разных валютах действует курс банка на момент перевода.'
        : 'Комиссия и лимит показаны на следующем шаге. Крупный перевод подтверждается одноразовым кодом. Если зачисление не удастся, деньги останутся на вашем счёте.'
    }</p>
    <button class="btn btn--lg xfer__go" type="submit">Перевести</button>
  </div>
</form>
</section>`,
    mount(root) {
      // валюта списания рядом с суммой следует за выбранным счётом
      const select = root.querySelector('#fromAccountId');
      const cur = root.querySelector('#xfer-cur');
      const sync = () => {
        const option = select?.options[select.selectedIndex];
        if (option?.dataset.currency) cur.textContent = option.dataset.currency;
      };
      select?.addEventListener('change', sync);
      sync();

      // между своими счетами в разных валютах: сколько зачислится по курсу банка
      const preview = root.querySelector('#own-preview');
      const target = root.querySelector('#toAccountId');
      const amount = root.querySelector('#amount');
      let ask = 0;
      const update = async () => {
        if (!preview) return;
        const from = select.options[select.selectedIndex]?.dataset.currency;
        const to = target.options[target.selectedIndex]?.dataset.currency;
        const n = ++ask;
        if (!from || !to || from === to || !amount.value.trim()) {
          preview.textContent =
            from && to && from !== to
              ? `Сумма пересчитается из ${from} в ${to} по курсу банка.`
              : 'Если валюты разные, сумма пересчитается по курсу банка.';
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
