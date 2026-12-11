import { view } from '../../../lib/view.js';
import { accountOptions } from '../../../lib/account-ui.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { formatAmount, percent, decimalComma } from '../../../lib/format.js';

/** Сумма в форме по умолчанию, копейки (4 000 рублей), если минимум вклада меньше. */
const DEFAULT_AMOUNT = 400000;

/** Открытие вклада - выбор вклада, счёт списания, сумма с ползунком и живой расчёт дохода (формула одна, на сервере). */
export default async function page({ query, navigate }) {
  const [{ product, products, accounts }, v] = await Promise.all([
    api.get('/deposits/new', { product: query.product }),
    view(import.meta.url, 'deposit-new.html')
  ]);
  // ползунок работает в целых рублях, а суммы с сервера приходят в копейках
  const minRub = Math.round(Number(product.min_amount) / 100);
  const startAmount = formatAmount(Math.max(Number(product.min_amount), DEFAULT_AMOUNT));
  let timer = 0;
  let requestNo = 0;
  return {
    title: `Открыть вклад «${product.name}»`,
    body: v.render({
      products: products.map((p) => ({
        href: `/deposits/new?product=${p.id}`,
        current: p.id === product.id ? 'true' : null,
        name: `«${p.name}»`,
        note: `${p.term_months} мес., от ${formatAmount(p.min_amount)} ${p.currency}. ${p.capitalization ? 'Проценты прибавляются к вкладу' : 'Проценты выплачиваются на счёт'}`,
        rate: `${percent(p.rate_percent)}%`
      })),
      productId: product.id,
      accounts: accountOptions(accounts, null),
      noAccounts: !accounts.length,
      currency: product.currency,
      startAmount,
      placeholder: `От ${formatAmount(product.min_amount)}`,
      minRub,
      lead: `К получению через ${product.term_months} мес.`,
      rate: `${percent(product.rate_percent)}% годовых`,
      interestMode: product.capitalization ? 'капитализация' : 'на счёт',
      note: product.revocable
        ? 'При досрочном закрытии проценты пересчитываются по сниженной ставке.'
        : 'Досрочное закрытие по этому вкладу невозможно.'
    }),
    mount(root) {
      const form = root.querySelector('#dep-form');
      const input = root.querySelector('#amount');
      const range = root.querySelector('#amount-range');
      const income = root.querySelector('#calc-income');
      const total = root.querySelector('#calc-total');
      const bar = root.querySelector('#dep-bar');
      const sumEl = root.querySelector('#dep-sum');
      const cap = root.querySelector('#dep-income-cap');

      const money = (minor, currency) => `${formatAmount(minor)} ${currency}`;
      const toNumber = (text) => parseFloat(String(text).replace(/\s/g, '').replace(',', '.'));

      // Итог справа и полоса «вложено + доход». Полосу держим в пределах 60-94 %, чтобы обе части были видны.
      function showCalc(data) {
        income.textContent = data.ok ? money(data.income, data.currency) : '–';
        total.textContent = data.ok ? money(data.total, data.currency) : '–';
        if (!data.ok) return;
        const invested = data.total - data.income;
        const share = Math.round((invested / data.total) * 100);
        bar.style.setProperty('width', `${Math.max(60, Math.min(94, share))}%`);
        sumEl.textContent = money(invested, data.currency);
        cap.textContent = `Доход ${money(data.income, data.currency)}`;
      }

      // Пересчёт дохода на сервере при каждом изменении формы.
      async function update() {
        // requestNo - номер запроса. Ответ на устаревший запрос (сумму уже поменяли) не показываем.
        const mine = ++requestNo;
        income.classList.add('skeleton');
        total.classList.add('skeleton');
        try {
          const data = await api.get('/deposits/calc', { product: product.id, amount: input.value });
          if (mine !== requestNo) return;
          showCalc(data);
        } catch {
          // Расчёт - только подсказка, вклад можно открыть и без него.
        }
        if (mine === requestNo) {
          income.classList.remove('skeleton');
          total.classList.remove('skeleton');
        }
      }

      // расчёт запрашиваем после паузы ввода, а не на каждое движение ползунка
      const syncRange = () => {
        range.value = toNumber(input.value) || range.min;
      };
      range.addEventListener('input', () => {
        input.value = `${decimalComma(range.value)},00`;
        clearTimeout(timer);
        timer = setTimeout(update, 120);
      });
      input.addEventListener('input', () => {
        syncRange();
        clearTimeout(timer);
        timer = setTimeout(update, 250);
      });
      syncRange();
      if (input.value) update();

      bindForm(form, async (data) => {
        const result = await api.post('/deposits', data);
        flash('success', 'Вклад открыт');
        await navigate(`/deposits/${result.id}`);
      });
    },
    cleanup() {
      clearTimeout(timer);
      requestNo += 1;
    }
  };
}
