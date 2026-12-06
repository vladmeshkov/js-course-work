// Общие элементы экранов кредитного специалиста: оценка риска и возраст заёмщика.
import { html } from '../../lib/html.js';
import { percent } from '../../lib/format.js';

/** Пороги по умолчанию, как в настройках loan.pd_approve и loan.pd_manual. */
const DEFAULT_LIMITS = { pdApprove: 8, pdManual: 30 };

/**
 * Уровень риска заявки: по вероятности дефолта (регрессионная модель) или по баллу (балльная карта).
 * @returns {{level:'low'|'mid'|'high', label:string, value:string}}
 */
export function riskOf(a, limits = DEFAULT_LIMITS) {
  if (a.pd_percent !== null && a.pd_percent !== undefined) {
    const pd = Number(a.pd_percent);
    const level = pd <= limits.pdApprove ? 'low' : pd <= limits.pdManual ? 'mid' : 'high';
    return { level, label: LABELS[level], value: `${percent(pd)}%` };
  }
  const level = a.score >= 70 ? 'low' : a.score >= 45 ? 'mid' : 'high';
  return { level, label: LABELS[level], value: `${a.score} б.` };
}

const LABELS = { low: 'низкий риск', mid: 'средний риск', high: 'высокий риск' };

/** Цветная плашка риска: точка, значение и словесная оценка. */
export function riskBadge(a, limits) {
  const r = riskOf(a, limits);
  return html`<span class="risk risk--${r.level}"><i aria-hidden="true"></i><b>${r.value}</b> ${r.label}</span>`;
}

/** Полных лет на сегодня по дате рождения 'ГГГГ-ММ-ДД'. */
export function ageOf(birthDate) {
  const b = new Date(`${String(birthDate).slice(0, 10)}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age -= 1;
  return age;
}

/** Возраст словами: «31 год», «32 года», «35 лет». */
export function ageText(birthDate) {
  const n = ageOf(birthDate);
  const word =
    n % 10 === 1 && n % 100 !== 11
      ? 'год'
      : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)
        ? 'года'
        : 'лет';
  return `${n} ${word}`;
}
