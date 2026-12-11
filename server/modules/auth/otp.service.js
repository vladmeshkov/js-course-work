import { query, withTransaction } from '../../db/pool.js';
import { config } from '../../config/index.js';
import { lookupHash, randomCode } from '../../shared/crypto.js';
import { AppError, ValidationError } from '../../shared/errors.js';
import * as otpModel from './otp.model.js';
import * as mailService from '../notifications/mail.service.js';

// Одноразовые коды подтверждения операций (перевод, межбанк, подписание кредита).
// В базе лежит только хэш кода - даже с доступом к базе код не узнать.

const TTL_MINUTES = 5;
const MAX_ATTEMPTS = 3;

/**
 * Выдаёт одноразовый код для операции. Предыдущие неиспользованные коды той же операции аннулируются.
 * Отправляет код deliver, а функция только возвращает его - так его видят тесты и учебный режим без почты.
 * @param {number} userId
 * @param {string} purpose например "transfer:<id>"
 * @returns {Promise<string>} код
 */
export async function issue(userId, purpose, db = { query }) {
  const code = randomCode(6);
  await otpModel.revoke(db, userId, purpose);
  await otpModel.insert(db, {
    userId,
    purpose,
    // в хэш входят пользователь и операция - код от одного перевода не подойдёт к другому
    codeHash: lookupHash(`${userId}:${purpose}:${code}`),
    ttlMinutes: TTL_MINUTES
  });
  return code;
}

/**
 * Сколько ещё действует код операции и сколько попыток ввода осталось; null, если действующего кода нет.
 * @returns {Promise<{secondsLeft:number, attemptsLeft:number} | null>}
 */
export async function codeStatus(userId, purpose, db = { query }) {
  const row = await otpModel.findActive(db, userId, purpose);
  return row ? { secondsLeft: Number(row.seconds_left), attemptsLeft: MAX_ATTEMPTS - row.attempts } : null;
}

/**
 * Доставка кода подтверждения. Если почта настроена (SMTP_HOST) или это production, код уходит только письмом,
 * и сбой отправки - это ошибка. Без почты в учебной версии код показывается на странице (demo = true).
 * @param {number} userId
 * @param {string} code
 * @param {string} label для чего код, например «подтверждения перевода»
 * @returns {Promise<{ sentTo: string | null, demo: boolean }>}
 */
export async function deliver(userId, code, label) {
  if (mailService.enabled() || config.isProd) {
    return { sentTo: await mailService.sendCode(userId, code, label, { required: true }), demo: false };
  }
  return { sentTo: null, demo: true };
}

/**
 * Проверяет код. Верный код гасится, после MAX_ATTEMPTS неверных попыток тоже.
 * Строка кода блокируется в отдельной транзакции - параллельные запросы проверяются по очереди
 * и не получат лишних попыток. Неверная попытка сохраняется в базе до того, как уйдёт ответ с ошибкой.
 * @throws {AppError} если код неверный, просрочен или попытки исчерпаны
 */
export async function verify(userId, purpose, code) {
  const typed = String(code ?? '').trim();
  // Опечатка в формате (буквы, не та длина) попытку не тратит.
  if (!/^\d{6}$/.test(typed)) throw new ValidationError({ code: 'Код состоит из 6 цифр' }, 'Код состоит из 6 цифр');
  const failure = await withTransaction(async (db) => {
    const row = await otpModel.lockActive(db, userId, purpose);
    if (!row) return new AppError('Код недействителен или истёк. Запросите новый', 400, 'otp_expired');
    if (lookupHash(`${userId}:${purpose}:${typed}`) !== row.code_hash) {
      const attempts = row.attempts + 1;
      const left = MAX_ATTEMPTS - attempts;
      // После последней попытки код гасится.
      await otpModel.registerAttempt(db, row.id, attempts, left <= 0);
      const message =
        left > 0 ? `Неверный код. Осталось попыток: ${left}` : 'Неверный код. Попытки исчерпаны, запросите новый';
      return new AppError(message, 400, 'otp_wrong');
    }
    await otpModel.markUsed(db, row.id);
    return null;
  });
  if (failure) throw failure;
}
