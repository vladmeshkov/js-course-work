import rateLimit from 'express-rate-limit';
import { config } from '../../config/index.js';
import { AppError } from '../errors.js';

/**
 * Ограничение частоты запросов с одного адреса. Превышение отдаётся как обычная ошибка API (JSON с текстом
 * на русском), иначе библиотека отвечает английским текстом и интерфейс показывает только «Не удалось выполнить запрос».
 * @param {number} windowMs окно, мс
 * @param {number} limit запросов в окне
 * @param {string} message текст для пользователя
 * @param {{ skip?: () => boolean }} [options]
 */
export function limiter(windowMs, limit, message, { skip = () => config.isTest } = {}) {
  return rateLimit({
    windowMs,
    limit,
    skip,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res, next) => next(new AppError(message, 429, 'rate_limited'))
  });
}
