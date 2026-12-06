// Общие помощники страниц переводов и платежей.
import { html } from '../../lib/html.js';
import { formatAmount } from '../../lib/format.js';

/** «1 услуга», «2 услуги», «5 услуг»: слово после числа. */
export function servicesWord(count) {
  const n = Number(count);
  if (n % 10 === 1 && n % 100 !== 11) return 'услуга';
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return 'услуги';
  return 'услуг';
}

/**
 * Варианты выпадающего списка счетов: «Название, 1 234,56 BYN». При удержанных суммах показывается доступный остаток,
 * заблокированный счёт виден, но выбрать его нельзя. skip - счёт, который не предлагать (уже выбран в другом списке).
 */
export function accountOptions(accounts, selected, { withCurrency = false, skip = null } = {}) {
  const usable = accounts.filter((a) => a.status !== 'frozen' && String(a.id) !== String(skip));
  const chosen = usable.some((a) => String(a.id) === String(selected)) ? selected : usable[0]?.id;
  return accounts.map((a) => {
    const frozen = a.status === 'frozen';
    const sum = a.held > 0 ? `доступно ${formatAmount(a.balance - a.held)}` : formatAmount(a.balance);
    const label = frozen ? `${a.title}, заблокирован` : `${a.title}, ${sum} ${a.currency}`;
    return html`<option value="${a.id}"${withCurrency ? html` data-currency="${a.currency}"` : ''}${frozen ? ' disabled' : ''}${String(chosen) === String(a.id) ? ' selected' : ''}>${label}</option>`;
  });
}

/** Строка про комиссию поставщика: «, комиссия 1,5%». */
export function feeNote(feePercent) {
  return Number(feePercent) > 0 ? `, комиссия ${String(Number(feePercent)).replace('.', ',')}%` : '';
}

/** Плашка с учебным кодом подтверждения (когда почта не настроена). */
export function demoCodeNote(demoCode) {
  return demoCode
    ? html`<div class="alert alert--info">Учебная версия: код вместо письма показан здесь: <b>${demoCode}</b></div>`
    : '';
}
