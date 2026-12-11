/**
 * Деньги хранятся целым числом копеек (минимальных единиц валюты). Float не используется.
 */

/**
 * Разбирает строку «1 234,56» или «1234.5» в копейки.
 * @param {string} text
 * @returns {number | null} копейки или null, если строка не является суммой
 */
export function parseAmount(text) {
  const clean = String(text ?? '')
    .replace(/\s/g, '')
    .replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * Форматирует копейки как «1 234,56».
 * @param {number} minor
 */
export function formatAmount(minor) {
  const sign = minor < 0 ? '−' : '';
  const abs = Math.abs(minor);
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole},${frac}`;
}

/**
 * Единое правило округления для всей системы - до ближайшей копейки, половина вверх.
 * @param {number} value дробное значение в копейках
 */
export function roundMinor(value) {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/**
 * Процент от суммы в копейках.
 * @param {number} minor
 * @param {number} percent например 1.5
 */
export function percentOf(minor, percent) {
  // считается в целых - процент переводится в десятитысячные доли (0,35 % = 3500), иначе двоичная дробь
  // даёт 38,4999... вместо 38,5 и округление «половина вверх» срабатывает не туда
  const units = BigInt(Math.round(Number(percent) * 10000));
  const value = BigInt(Math.abs(minor)) * units;
  const rounded = Number((value + 500000n) / 1000000n);
  return minor < 0 ? -rounded : rounded;
}

/**
 * Число с десятичной запятой без группировки разрядов, например «12,5».
 * @param {number | string} value
 */
export const decimalComma = (value) => String(value).replace('.', ',');

/**
 * Копейки в виде значения поля ввода, например «1234,5» (без пробелов, чтобы parseAmount принял его обратно).
 * @param {number} minor
 */
export const amountForInput = (minor) => decimalComma(minor / 100);

/**
 * Копейки с двумя знаками без группировки, например «1234,50» (CSV для Excel).
 * @param {number} minor
 */
export const amountPlain = (minor) => decimalComma((minor / 100).toFixed(2));

/** Сумма с валютой для текстов уведомлений и сообщений, например «1 234,56 BYN». */
export const money = (minor, currency = 'BYN') => `${formatAmount(minor)} ${currency}`;
