import rateLimit from 'express-rate-limit';
import { config } from '../../config/index.js';
import { AppError } from '../errors.js';

/**
 * Ограничение частоты запросов с одного адреса. Превышение отдаётся как обычная ошибка API (JSON с текстом
 * на русском), иначе библиотека отвечает английским текстом и интерфейс показывает только «Не удалось выполнить запрос».
 * @param {number} windowMs окно, мс
 * @param {number} limit запросов в окне
 * @param {string} message текст для пользователя
 */
export function limiter(windowMs, limit, message) {
  return rateLimit({
    windowMs,
    limit,
    // в автотестах все запросы идут с одного адреса, лимит им не нужен
    skip: () => config.isTest,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res, next) => next(new AppError(message, 429, 'rate_limited'))
  });
}
