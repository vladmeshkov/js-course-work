// Выбор счёта в формах: общий для переводов, платежей, вкладов, кредитов и карт.
// В разметке: <select><template data-each="accounts"><option data-attr="value:id; data-currency:currency;
// disabled:disabled; selected:selected" data-text="label"></option></template></select>
// Учебный код подтверждения (когда почта не настроена) страницы показывают блоком
// <template data-if="demoCode"><div class="alert alert--info">… <b data-text="demoCode"></b></div></template>.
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
    return {
      id: a.id,
      currency: withCurrency ? a.currency : null,
      disabled: frozen,
      selected: String(chosen) === String(a.id),
      label: frozen ? `${a.title}, заблокирован` : `${a.title}, ${sum} ${a.currency}`
    };
  });
}
