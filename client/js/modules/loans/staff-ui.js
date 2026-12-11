// Общие элементы экранов кредитного специалиста - оценка риска, нагрузка и возраст заёмщика.
// Пороги (limits) приходят с сервера из настроек банка, своих чисел здесь нет.
import { percent } from '../../lib/format.js';

/**
 * Уровень риска заявки - по вероятности дефолта (регрессионная модель) или по баллу (балльная карта).
 * В разметке - <span data-attr="class:risk.cls"><i aria-hidden="true"></i><b data-text="risk.value"></b> ...</span>
 * @returns {{level:'low'|'mid'|'high', cls:string, label:string, value:string}}
 */
export function riskOf(a, limits) {
  // если модель посчитала PD, уровень риска берём по нему
  const risk = (level, value) => ({ level, cls: `risk risk--${level}`, label: LABELS[level], value });
  if (a.pd_percent !== null && a.pd_percent !== undefined) {
    const pd = Number(a.pd_percent);
    return risk(levelByPd(pd, limits), `${percent(pd)}%`);
  }
  return risk(levelByScore(a.score, limits), `${a.score} б.`);
}

/** Чем меньше вероятность дефолта, тем ниже риск. Пороги те же, что у автоматического решения. */
function levelByPd(pd, limits) {
  if (pd <= limits.pdApprove) return 'low';
  if (pd <= limits.pdManual) return 'mid';
  return 'high';
}

/** У балльной карты наоборот - чем больше баллов, тем надёжнее заёмщик. */
function levelByScore(score, limits) {
  if (score >= limits.scoreApprove) return 'low';
  if (score >= limits.scoreManual) return 'mid';
  return 'high';
}

const LABELS = { low: 'низкий риск', mid: 'средний риск', high: 'высокий риск' };

/** С какой доли предела нагрузка уже подсвечивается как высокая. */
const DTI_WARN_SHARE = 0.85;

/** Нагрузка близко к пределу банка или выше - такую строку стоит рассмотреть внимательнее. */
export const dtiHigh = (dti, maxDti) => dti > maxDti * DTI_WARN_SHARE;

/** Полных лет на сегодня по дате рождения 'ГГГГ-ММ-ДД'. */
export function ageOf(birthDate) {
  const b = new Date(`${String(birthDate).slice(0, 10)}T00:00:00`);
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age -= 1;
  return age;
}

/** Возраст словами, например «31 год», «32 года», «35 лет». */
export function ageText(birthDate) {
  const n = ageOf(birthDate);
  let word = 'лет';
  if (n % 10 === 1 && n % 100 !== 11) word = 'год';
  else if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) word = 'года';
  return `${n} ${word}`;
}
