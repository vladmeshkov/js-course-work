// Блок «Конвертер и курсы»: общий для главной гостя и страницы курсов.
import { html } from './html.js';
import { api } from './api.js';
import { flag } from './flags.js';
import { icon } from './icons.js';
import { formatAmount, dmy } from './format.js';

/** Валюты конвертера: рубль и валюты из курсов. */
function currencies(rates) {
  return [{ currency: 'BYN', code: 'byn', name: 'Белорусский рубль' }, ...rates];
}

/** Поле валюты: флаг, сумма и выпадающий выбор. */
function convSide(id, label, list, selected, input) {
  const cur = list.find((c) => c.currency === selected) ?? list[0];
  return html`<div class="conv__box">
    <label for="${id}-cur" class="small muted">${label}</label>
    <div class="conv__line">
      <span class="conv__flag" data-flag="${id}">${flag(cur.code, 40, { round: true })}</span>
      ${input}
      <select class="conv__select" id="${id}-cur" aria-label="${label}: валюта">${list.map(
        (c) =>
          html`<option value="${c.currency}" data-code="${c.code}"${c.currency === selected ? ' selected' : ''}>${c.currency}</option>`
      )}</select>
    </div>
  </div>`;
}

/** Разметка блока. rates: список из GET /api/home или /api/rates. */
export function ratesBlock(rates) {
  const list = currencies(rates);
  return html`<section class="duo" aria-label="Валюты">
  <div class="panel conv">
    <div><h2>Конвертер валют</h2><p class="muted m0 mt8">Любая пара валют по курсам банка.</p></div>
    <form class="conv__form" id="converter">
      ${convSide('from', 'Отдаёте', list, 'BYN', html`<input id="conv-amount" class="conv__input" value="1000" inputmode="decimal" autocomplete="off" aria-label="Сумма">`)}
      <button class="conv__swap" type="button" id="conv-swap" aria-label="Поменять валюты местами">${icon('swap', 22)}</button>
      ${convSide('to', 'Получаете', list, rates[0]?.currency ?? 'USD', html`<output class="conv__input conv__out" id="conv-result" aria-live="polite">–</output>`)}
      <p class="conv__rate small muted m0" id="conv-rate"></p>
    </form>
  </div>
  <div class="panel rates">
    <div class="between"><h2>Курсы на сегодня</h2><span class="muted2 small">${rates[0] ? dmy(rates[0].date) : ''}, Минск</span></div>
    <div class="rates__head small muted2"><span>Валюта</span><span>Покупаем</span><span>Продаём</span></div>
    ${rates.map(
      (r) => html`<div class="rate-row">
        <span class="rate-row__cur">${flag(r.code, 40, { round: true })}<span class="rate-row__name"><b>${r.currency}</b><span class="small muted2">${r.name}${r.scale > 1 ? ', за ' + r.scale : ''}</span></span></span>
        <b class="rate-row__num">${r.buy}</b>
        <b class="rate-row__num">${r.sell}</b>
      </div>`
    )}
    <p class="small muted2 m0">Курсы Национального банка со спредом ТалерБанка, обновляются при закрытии дня.</p>
  </div>
</section>`;
}

/** Плавно меняет число в элементе от прежнего значения к новому (копейки). */
function tween(el, to) {
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = String(to);
  if (calm() || !Number.isFinite(from) || from === to) {
    el.textContent = formatAmount(to);
    return;
  }
  cancelAnimationFrame(Number(el.dataset.frame));
  let start = null;
  const step = (ts) => {
    if (start === null) start = ts;
    const t = Math.min((ts - start) / 450, 1);
    el.textContent = formatAmount(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) el.dataset.frame = String(requestAnimationFrame(step));
  };
  el.dataset.frame = String(requestAnimationFrame(step));
}

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Оживляет конвертер: расчёт делает сервер по курсам банка, формула одна на всю систему. */
export function mountConverter(root) {
  const amount = root.querySelector('#conv-amount');
  const result = root.querySelector('#conv-result');
  const fromSel = root.querySelector('#from-cur');
  const toSel = root.querySelector('#to-cur');
  const rateLine = root.querySelector('#conv-rate');
  if (!amount || !fromSel) return;
  let timer;
  let seq = 0;

  const syncFlag = (select, id) => {
    const code = select.options[select.selectedIndex].dataset.code;
    root.querySelector(`[data-flag="${id}"]`).innerHTML = String(flag(code, 40, { round: true }));
  };

  async function update() {
    const mine = ++seq;
    const from = fromSel.value;
    const to = toSel.value;
    try {
      const [d, one] = await Promise.all([
        api.get('/rates/convert', { from, to, amount: amount.value }),
        api.get('/rates/convert', { from, to, amount: '1' })
      ]);
      if (mine !== seq) return;
      if (d.ok) tween(result, d.result);
      else {
        result.textContent = '–';
        result.dataset.value = '0';
      }
      rateLine.textContent = one.ok ? `1 ${from} = ${formatAmount(one.result)} ${to}` : '';
    } catch {
      /* оставляем прежний результат */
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
  amount.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(update, 200);
  });
  update();
}
