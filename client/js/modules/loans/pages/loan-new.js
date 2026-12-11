import { view } from '../../../lib/view.js';
import { accountOptions } from '../../../lib/account-ui.js';
import { api } from '../../../lib/api.js';
import { bindForm } from '../../../lib/ui.js';
import { formatAmount, dmy, percent, EMPTY } from '../../../lib/format.js';

// сколько строк графика видно до кнопки «Показать весь график»
const PREVIEW_ROWS = 6;

/** Заявка на кредит - ползунки суммы и срока, талон с предварительным расчётом и график платежей (расчёт на сервере). */
export default async function page({ query, navigate }) {
  const [{ product, accounts, maxDti }, v] = await Promise.all([
    api.get('/loans/new', { product: query.product }),
    view(import.meta.url, 'loan-new.html')
  ]);
  // ползунки работают в целых рублях, границы продукта приходят в копейках
  const minA = Math.round(Number(product.min_amount) / 100);
  const maxA = Math.round(Number(product.max_amount) / 100);
  const rateTxt = percent(product.rate_percent);
  // Начинаем с 15 000 BYN на 36 месяцев, но не выходя за границы продукта (у «Быстрого» они меньше).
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

      const num = (value) => parseFloat(String(value).replace(/\s/g, '').replace(',', '.'));
      const byn = (minor) => `${formatAmount(minor)} BYN`;

      // Сервер не смог посчитать (например, сумма вне границ продукта) - старые цифры убираем, показываем причину.
      function showProblem(errors) {
        table.hidden = true;
        more.hidden = true;
        summary.hidden = true;
        for (const id of ['loan-pmt', 'loan-over', 'loan-total']) byId(id).textContent = EMPTY;
        byId('loan-count').textContent = '';
        byId('loan-ratio').textContent = '';
        hint.textContent = Object.values(errors ?? {}).join('. ') || 'Введите сумму и срок, график появится здесь.';
        hint.hidden = false;
      }

      // В графике сначала первые несколько платежей, по кнопке - все.
      function showTable(rows) {
        const shown = showAll ? rows : rows.slice(0, PREVIEW_ROWS);
        body.replaceChildren(
          ...shown.map((r) =>
            v.part('row', {
              no: r.no,
              date: dmy(r.dueDate),
              principal: formatAmount(r.principal),
              interest: formatAmount(r.interest),
              total: formatAmount(r.total),
              balance: formatAmount(r.balanceAfter)
            })
          )
        );
        table.hidden = false;
        more.hidden = rows.length <= PREVIEW_ROWS;
        more.textContent = showAll ? 'Свернуть' : 'Показать весь график';
        byId('loan-count').textContent = showAll
          ? `все ${rows.length}`
          : `первые ${Math.min(PREVIEW_ROWS, rows.length)} из ${rows.length}`;
      }

      // Какую долю дохода съест платёж. Предел maxDti приходит из настроек банка (норма Нацбанка - 40 %).
      function showLoad(payment) {
        const income = num(f.income.value);
        const ratio = byId('loan-ratio');
        if (!(income > 0)) {
          ratio.textContent = 'Укажите доход, чтобы оценить нагрузку.';
          ratio.className = 'talon__ratio';
          return;
        }
        // платёж в копейках, доход клиент вводит в рублях
        const share = Math.round((payment / 100 / income) * 100);
        const fine = share <= maxDti;
        ratio.textContent = `${share}% дохода уйдёт на платёж. ${fine ? 'Это в пределах нормы банка.' : `Банк одобряет, если не больше ${maxDti}%.`}`;
        ratio.className = `talon__ratio ${fine ? 'is-ok' : 'is-bad'}`;
      }

      // Талон справа и итоги под графиком.
      function render(data) {
        if (!data.ok) return showProblem(data.errors);
        last = data;
        hint.hidden = true;
        showTable(data.rows);
        const first = data.rows[0].total;
        byId('loan-pmt').textContent = formatAmount(first);
        byId('loan-pmt-label').textContent =
          f.scheduleType.value === 'annuity' ? 'Платёж в месяц' : 'Первый платёж, дальше меньше';
        byId('loan-over').textContent = byn(data.overpay);
        byId('loan-total').textContent = byn(data.total);
        showLoad(first);
        summary.replaceChildren(
          v.part('summary', { first: byn(first), total: byn(data.total), overpay: byn(data.overpay) })
        );
        summary.hidden = false;
      }

      // Пересчёт графика на сервере при каждом изменении формы.
      async function update() {
        // ответ на устаревший запрос (сумму уже поменяли) не рисуем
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
          // Расчёт - только подсказка, заявку можно отправить и без него.
        }
        if (mine === requestNo) {
          table.classList.remove('is-pending');
          summary.classList.remove('is-pending');
        }
      }

      // Пересчёт с небольшой задержкой - пока ползунок едет, не засыпаем сервер запросами.
      const schedule = (delay) => {
        clearTimeout(timer);
        timer = setTimeout(update, delay);
      };

      // Поля ввода и ползунки показывают одно и то же - правка в поле двигает ползунок.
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
