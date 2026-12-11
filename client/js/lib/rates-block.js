// Блок «Конвертер и курсы», общий для главной гостя и страницы курсов.
import { api } from './api.js';
import { flagOf } from './flags.js';
import { formatAmount, dmy } from './format.js';
import { view } from './view.js';

let blockView = null;

/** Валюты конвертера - рубль и валюты из курсов. */
function currencies(rates) {
  return [{ currency: 'BYN', code: 'byn', name: 'Белорусский рубль' }, ...rates];
}

/** Варианты выбора валюты - из списка, выбранная отмечена. */
const choices = (list, selected) => list.map((c) => ({ ...c, selected: c.currency === selected }));

/**
 * Загружает разметку блока (rates-block.html) и возвращает функцию, которая собирает блок по курсам.
 * rates - список из GET /api/home или /api/rates, exchange - показывать ссылку на обмен (не для сотрудника).
 */
export async function loadRatesBlock() {
  blockView = await view(import.meta.url, 'rates-block.html');
  return (rates, { exchange = true } = {}) => {
    const list = currencies(rates);
    const to = rates[0]?.currency ?? 'USD';
    const flagFor = (currency) => flagOf((list.find((c) => c.currency === currency) ?? list[0]).code, { round: true });
    return blockView.part('block', {
      fromList: choices(list, 'BYN'),
      toList: choices(list, to),
      fromFlag: flagFor('BYN'),
      toFlag: flagFor(to),
      exchange,
      dateText: `${rates[0] ? `на ${dmy(rates[0].date)}, ` : ''}Минск`,
      rates: rates.map((r) => ({
        ...r,
        flag: flagOf(r.code, { round: true }),
        name: `${r.name}${r.scale > 1 ? ', за ' + r.scale : ''}`
      }))
    });
  };
}

/** Плавно меняет число в элементе от прежнего значения к новому (копейки). */
function tween(el, to) {
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = String(to);
  if (calm() || !Number.isFinite(from) || from === to) {
    el.textContent = formatAmount(to);
    return;
  }
  // Если прошлая анимация ещё идёт, останавливаем её, иначе две анимации спорили бы за одно число.
  cancelAnimationFrame(Number(el.dataset.frame));
  let start = null;
  // плавно докручиваем число до нового значения
  const step = (ts) => {
    if (start === null) start = ts;
    const t = Math.min((ts - start) / 450, 1);
    el.textContent = formatAmount(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) el.dataset.frame = String(requestAnimationFrame(step));
  };
  el.dataset.frame = String(requestAnimationFrame(step));
}

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Оживляет конвертер - расчёт делает сервер по курсам банка, формула одна на всю систему. */
export function mountConverter(root) {
  const amount = root.querySelector('#conv-amount');
  const result = root.querySelector('#conv-result');
  const fromSel = root.querySelector('#from-cur');
  const toSel = root.querySelector('#to-cur');
  const rateLine = root.querySelector('#conv-rate');
  const also = root.querySelector('#conv-also');
  if (!amount || !fromSel) return;
  let timer;
  let seq = 0;

  // флаг рядом со списком меняется вместе с выбранной валютой
  const syncFlag = (select, id) => {
    const f = flagOf(select.options[select.selectedIndex].dataset.code, { round: true });
    const img = root.querySelector(`[data-flag="${id}"] img`);
    img.src = f.src;
    img.alt = f.alt;
  };

  // Под результатом - та же сумма в остальных валютах.
  const showAlso = (others, answers) =>
    also.replaceChildren(
      blockView.part('also', {
        rows: others.map((o, i) => ({
          flag: flagOf(o.dataset.code, { round: true }),
          currency: o.value,
          amount: answers[i].ok ? formatAmount(answers[i].result) : '–'
        }))
      })
    );

  const showResult = (answer) => {
    if (answer.ok) return tween(result, answer.result);
    result.textContent = '–';
    result.dataset.value = '0';
  };

  // Запрашивает расчёт у сервера при каждом изменении суммы или валют.
  async function update() {
    // seq - номер запроса. Если пользователь успел изменить сумму, ответ на старый запрос не показываем.
    const mine = ++seq;
    const from = fromSel.value;
    const to = toSel.value;
    const others = [...fromSel.options].filter((o) => o.value !== from && o.value !== to);
    try {
      // Сумма пользователя, затем одна единица валюты для строки курса, затем остальные валюты.
      const [main, one, ...rest] = await Promise.all([
        api.get('/rates/convert', { from, to, amount: amount.value }),
        api.get('/rates/convert', { from, to, amount: '1' }),
        ...others.map((o) => api.get('/rates/convert', { from, to: o.value, amount: amount.value }))
      ]);
      if (mine !== seq) return;
      showAlso(others, rest);
      showResult(main);
      rateLine.textContent = one.ok ? `1 ${from} = ${formatAmount(one.result)} ${to}` : '';
    } catch {
      // Сеть подвела - оставляем прежний результат.
    }
  }

  fromSel.addEventListener('change', () => {
    syncFlag(fromSel, 'from');
    update();
  });
  toSel.addEventListener('change', () => {
    syncFlag(toSel, 'to');
    update();
  });
  root.querySelector('#conv-swap').addEventListener('click', (e) => {
    [fromSel.value, toSel.value] = [toSel.value, fromSel.value];
    syncFlag(fromSel, 'from');
    syncFlag(toSel, 'to');
    e.currentTarget.classList.toggle('is-turned');
    update();
  });
  root.querySelector('#converter').addEventListener('submit', (e) => e.preventDefault());
  root.querySelectorAll('[data-amount]').forEach((b) =>
    b.addEventListener('click', () => {
      amount.value = b.dataset.amount;
      update();
    })
  );
  amount.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(update, 200);
  });
  update();
}
