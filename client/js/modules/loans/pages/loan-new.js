import { view } from '../../../lib/view.js';
import { accountOptions } from '../../../lib/account-ui.js';
import { api } from '../../../lib/api.js';
import { bindForm } from '../../../lib/ui.js';
import { formatAmount, dmy, percent, EMPTY } from '../../../lib/format.js';

const PREVIEW_ROWS = 6;

/** Заявка на кредит: ползунки суммы и срока, талон с предварительным расчётом и график платежей (расчёт на сервере). */
export default async function page({ query, navigate }) {
  const [{ product, accounts }, v] = await Promise.all([
    api.get('/loans/new', { product: query.product }),
    view(import.meta.url, 'loan-new.html')
  ]);
  const minA = Math.round(Number(product.min_amount) / 100);
  const maxA = Math.round(Number(product.max_amount) / 100);
  const rateTxt = percent(product.rate_percent);
  // начальные значения внутри границ продукта (у «Быстрого» максимум меньше 15 000 BYN и 36 месяцев)
  const startAmount = Math.min(Math.max(15000, minA), maxA);
  const startTerm = Math.min(Math.max(36, Number(product.min_term)), Number(product.max_term));
  let timer = 0;
  let requestNo = 0;
  return {
    title: `Кредит «${product.name}»`,
    body: v.render({
      heading: product.name.startsWith('Кредит') ? product.name : `Кредит ${product.name}`,
      rateLine: `Ставка ${rateTxt}% годовых`,
      limits: `От ${formatAmount(product.min_amount)} до ${formatAmount(product.max_amount)} BYN на срок до ${product.max_term} мес.`,
      productId: product.id,
      amount: formatAmount(startAmount * 100),
      placeholder: `От ${formatAmount(product.min_amount)}`,
      minA,
      maxA,
      startAmount,
      minText: minA.toLocaleString('ru-RU'),
      maxText: maxA.toLocaleString('ru-RU'),
      minTerm: product.min_term,
      maxTerm: product.max_term,
      startTerm,
      accounts: accountOptions(accounts, null),
      rate: `${rateTxt}% годовых`
    }),
    mount(root) {
      const form = root.querySelector('#loan-form');
      const f = form.elements;
      const table = root.querySelector('#loan-table');
      const body = table.querySelector('tbody');
      const summary = root.querySelector('#loan-summary');
      const hint = root.querySelector('#loan-hint');
      const more = root.querySelector('#loan-more');
      const amountRange = root.querySelector('#amount-range');
      const termRange = root.querySelector('#term-range');
      const byId = (id) => root.querySelector(`#${id}`);
      let showAll = false;
      let last = null;

      const num = (v) => parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));

      function cell(tr, text, strong) {
        const td = document.createElement('td');
        td.textContent = text;
        if (strong) td.className = 'strong';
        tr.appendChild(td);
      }

      function fact(label, value) {
        const wrap = document.createElement('div');
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value;
        wrap.append(dt, dd);
        return wrap;
      }

      function render(data) {
        body.textContent = '';
        summary.textContent = '';
        if (!data.ok) {
          // расчёт невозможен: прежние цифры убираются, вместо подсказки видна причина от сервера
          table.hidden = true;
          more.hidden = true;
          summary.hidden = true;
          for (const id of ['loan-pmt', 'loan-over', 'loan-total']) byId(id).textContent = EMPTY;
          byId('loan-count').textContent = '';
          byId('loan-ratio').textContent = '';
          hint.textContent =
            Object.values(data.errors ?? {}).join('. ') || 'Введите сумму и срок, график появится здесь.';
          hint.hidden = false;
          return;
        }
        hint.hidden = true;
        table.hidden = false;
        last = data;
        const shown = showAll ? data.rows : data.rows.slice(0, PREVIEW_ROWS);
        shown.forEach((r) => {
          const tr = document.createElement('tr');
          cell(tr, r.no);
          cell(tr, dmy(r.dueDate));
          cell(tr, formatAmount(r.principal));
          cell(tr, formatAmount(r.interest));
          cell(tr, formatAmount(r.total), true);
          cell(tr, formatAmount(r.balanceAfter));
          body.appendChild(tr);
        });
        more.hidden = data.rows.length <= PREVIEW_ROWS;
        more.textContent = showAll ? 'Свернуть' : 'Показать весь график';
        byId('loan-count').textContent = showAll
          ? `все ${data.rows.length}`
          : `первые ${Math.min(PREVIEW_ROWS, data.rows.length)} из ${data.rows.length}`;
        const first = data.rows[0].total;
        byId('loan-pmt').textContent = formatAmount(first);
        byId('loan-pmt-label').textContent =
          f.scheduleType.value === 'annuity' ? 'Платёж в месяц' : 'Первый платёж, дальше меньше';
        byId('loan-over').textContent = `${formatAmount(data.overpay)} BYN`;
        byId('loan-total').textContent = `${formatAmount(data.total)} BYN`;
        const income = num(f.income.value);
        const ratio = byId('loan-ratio');
        if (income > 0) {
          const share = Math.round((first / 100 / income) * 100);
          ratio.textContent = `${share}% дохода уйдёт на платёж. ${share <= 40 ? 'Это в пределах нормы банка.' : 'Банк одобряет, если не больше 40%.'}`;
          ratio.className = `talon__ratio ${share <= 40 ? 'is-ok' : 'is-bad'}`;
        } else {
          ratio.textContent = 'Укажите доход, чтобы оценить нагрузку.';
          ratio.className = 'talon__ratio';
        }
        summary.hidden = false;
        summary.append(
          fact('Первый платёж', `${formatAmount(data.rows[0].total)} BYN`),
          fact('Всего выплат', `${formatAmount(data.total)} BYN`),
          fact('Переплата', `${formatAmount(data.overpay)} BYN`)
        );
      }

      async function update() {
        const mine = ++requestNo;
        table.classList.add('is-pending');
        summary.classList.add('is-pending');
        try {
          const data = await api.get('/loans/calc', {
            product: product.id,
            amount: f.amount.value,
            term: f.termMonths.value,
            type: f.scheduleType.value
          });
          if (mine === requestNo) render(data);
        } catch {
          /* расчёт необязателен: заявку можно отправить и без него */
        }
        if (mine === requestNo) {
          table.classList.remove('is-pending');
          summary.classList.remove('is-pending');
        }
      }

      const schedule = (delay) => {
        clearTimeout(timer);
        timer = setTimeout(update, delay);
      };

      function sync() {
        const a = num(f.amount.value);
        if (isFinite(a)) amountRange.value = a;
        if (isFinite(num(f.termMonths.value))) termRange.value = num(f.termMonths.value);
      }

      amountRange.addEventListener('input', () => {
        f.amount.value = `${amountRange.value},00`;
        schedule(150);
      });
      termRange.addEventListener('input', () => {
        f.termMonths.value = termRange.value;
        schedule(150);
      });
      more.addEventListener('click', () => {
        showAll = !showAll;
        if (last) render(last);
      });
      f.income.addEventListener('input', () => {
        if (last) render(last);
      });
      form.addEventListener('change', (e) => {
        if (e.target.name === 'scheduleType') {
          clearTimeout(timer);
          update();
        }
      });
      ['amount', 'termMonths'].forEach((name) => {
        f[name].addEventListener('input', () => {
          sync();
          schedule(250);
        });
      });
      sync();
      update();

      bindForm(form, async (data) => {
        const result = await api.post('/loans', data);
        await navigate(`/loans/applications/${result.id}`);
      });
    },
    cleanup() {
      clearTimeout(timer);
      requestNo += 1;
    }
  };
}
