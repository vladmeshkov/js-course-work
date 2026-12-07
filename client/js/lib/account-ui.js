// Выбор счёта в формах и плашка учебного кода подтверждения: общие для переводов, платежей, вкладов, кредитов и карт.
import { html } from './html.js';
import { formatAmount } from './format.js';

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

/** Плашка с учебным кодом подтверждения (когда почта не настроена). */
export function demoCodeNote(demoCode) {
  return demoCode
    ? html`<div class="alert alert--info">Учебная версия: код вместо письма показан здесь: <b>${demoCode}</b></div>`
    : '';
}
