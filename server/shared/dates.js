/** Работа с датами вида «ГГГГ-ММ-ДД» без часовых поясов. */
import { ValidationError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Даты хранятся строками 'ГГГГ-ММ-ДД', считаем в UTC, чтобы не мешал часовой пояс. */
function parse(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function format(d) {
  return d.toISOString().slice(0, 10);
}

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}

/** Число дней между датами (to минус from). */
export function daysBetween(from, to) {
  return Math.round((parse(to) - parse(from)) / DAY_MS);
}

/** Дата плюс days дней. */
export function addDays(date, days) {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
}

/** Прибавляет месяцы; если в нужном месяце нет такого числа, берётся последний день месяца. */
export function addMonths(date, months) {
  const d = parse(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return format(d);
}

/** Разбивает период [from, to) по календарным годам - [{year, days}]. */
export function splitByYear(from, to) {
  const parts = [];
  let cursor = from;
  while (cursor < to) {
    const year = Number(cursor.slice(0, 4));
    const yearEnd = `${year + 1}-01-01`;
    const end = to < yearEnd ? to : yearEnd;
    parts.push({ year, days: daysBetween(cursor, end) });
    cursor = end;
  }
  return parts;
}

/**
 * Дата для текста уведомлений и списков - ДД.ММ.ГГГГ.
 * @param {string|Date} value дата ГГГГ-ММ-ДД или момент времени
 */
export function formatDate(value) {
  const iso = value instanceof Date ? value.toISOString() : String(value);
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

/** Настоящая ли дата вида ГГГГ-ММ-ДД (2026-13-45 не проходит). */
export function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && format(parse(value)) === value;
}

/**
 * Период отчёта или выписки из запроса - пустые границы берутся по умолчанию, даты проверяются на существование,
 * начало не позже конца, длина не больше maxDays.
 * @param {{from?: unknown, to?: unknown}} period
 * @param {{ to: string, from: (to: string) => string, maxDays: number }} defaults
 * @returns {{from: string, to: string}}
 */
export function parsePeriod(period, { to: defaultTo, from: defaultFrom, maxDays }) {
  const to = period.to || defaultTo;
  const from = period.from || defaultFrom(to);
  if (!isDate(from) || !isDate(to)) throw new ValidationError({ from: 'Укажите период в формате ГГГГ-ММ-ДД' });
  if (from > to) throw new ValidationError({ from: 'Дата начала позже даты окончания' });
  if (daysBetween(from, to) > maxDays) throw new ValidationError({ from: `Период не длиннее ${maxDays} дней` });
  return { from, to };
}
