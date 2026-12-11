import { BusinessError, NotFoundError, ValidationError } from './errors.js';

/** Простые проверки полей форм. Каждая возвращает текст ошибки или null. */

export const rules = {
  /** Не длиннее n символов (под размер столбца в базе). */
  maxLength: (n) => (v) => (String(v ?? '').length <= n ? null : `Не длиннее ${n} символов`),
  required: (v) => (String(v ?? '').trim() ? null : 'Поле обязательно для заполнения'),
  /** Фамилия, имя, отчество - буквы (кириллица или латиница), дефис, пробел, апостроф; не короче двух букв. */
  personName: (v) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    return /^[A-Za-zА-Яа-яЁёІіЎў][A-Za-zА-Яа-яЁёІіЎў' -]*[A-Za-zА-Яа-яЁёІіЎў]$/.test(s)
      ? null
      : 'Только буквы, дефис и пробел, не короче двух букв';
  },
  login: (v) =>
    /^[a-z0-9._-]{3,32}$/.test(String(v ?? ''))
      ? null
      : 'От 3 до 32 символов: латинские строчные буквы, цифры, точка, дефис, подчёркивание',
  password: (v) => {
    const s = String(v ?? '');
    if (s.length < 8) return 'Пароль должен быть не короче 8 символов';
    // bcrypt учитывает только первые 72 байта, длиннее пароль молча обрезается
    if (Buffer.byteLength(s) > 72) return 'Пароль слишком длинный: не больше 72 латинских символов';
    if (!/[A-Za-zА-Яа-я]/.test(s) || !/\d/.test(s)) return 'Пароль должен содержать буквы и цифры';
    return null;
  },
  phone: (v) =>
    /^\+375\d{9}$/.test(String(v ?? '').replace(/[\s()-]/g, '')) ? null : 'Телефон в формате +375291234567',
  email: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v)) ? null : 'Некорректный адрес электронной почты'),
  idNumber: (v) =>
    /^\d{7}[A-Z]\d{3}[A-Z]{2}\d$/.test(String(v ?? '').toUpperCase())
      ? null
      : 'Идентификационный номер: 7 цифр, буква, 3 цифры, 2 буквы, цифра',
  passport: (v) =>
    /^[A-Z]{2}\d{7}$/.test(String(v ?? '').toUpperCase()) ? null : 'Паспорт: две буквы и семь цифр, например MC1234567',
  adult: (v) => {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return 'Укажите дату рождения';
    const limit = new Date();
    limit.setFullYear(limit.getFullYear() - 18);
    return d <= limit ? null : 'Услуги доступны с 18 лет';
  }
};

/** Строковое значение поля формы - массивы и объекты (подделанный JSON) превращаются в пустую строку. */
export function text(v) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return '';
}

/**
 * Прогоняет значения через правила.
 * @param {Record<string, any>} values
 * @param {Record<string, Array<(v:any)=>string|null>>} schema
 * @returns {Record<string, string>} ошибки по полям (пусто, если всё верно)
 */
export function check(values, schema) {
  const errors = {};
  for (const [field, list] of Object.entries(schema)) {
    for (const rule of list) {
      const message = rule(values[field]);
      if (message) {
        errors[field] = message;
        break;
      }
    }
  }
  return errors;
}

/**
 * Числовой идентификатор (из адреса или поля формы) - целое положительное число, иначе 404.
 * Не даёт нечисловым значениям (NaN, «abc») дойти до SQL.
 * @param {unknown} value
 * @param {string} [message]
 * @returns {number}
 */
export function parseId(value, message = 'Страница или запись не найдена') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new NotFoundError(message);
  return id;
}

/**
 * Обработчик router.param - проверяет числовой параметр адреса до вызова контроллера.
 * Подключение - router.param('id', idParam).
 */
export function idParam(req, res, next, value) {
  parseId(value);
  next();
}

/**
 * Шаблон для LIKE «содержит текст». Символы % и _ из ввода ищутся буквально, а не как подстановка
 * (иначе запрос «%» нашёл бы все записи).
 * @param {string} value
 * @param {{prefix?: boolean}} [options] prefix: только начало строки
 */
export function likePattern(value, { prefix = false } = {}) {
  const escaped = String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return prefix ? `${escaped}%` : `%${escaped}%`;
}

/**
 * Ключ идемпотентности денежной операции - клиент присылает случайный ключ на каждую отправку формы,
 * повтор с тем же ключом не проводит операцию второй раз. Ключ без области (scope) и автора не уникален,
 * поэтому в документ пишется `${scope}:${actorId}:${key}` (столбец idempotency_key, 120 символов).
 * @param {string} scope вид операции, например 'payment'
 * @param {number} actorId пользователь, отправивший форму
 * @param {unknown} key значение из запроса; если ключа нет, операция проводится без защиты от повтора
 * @returns {string | undefined}
 */
export function idempotencyKey(scope, actorId, key) {
  if (key === undefined || key === null || key === '') return undefined;
  if (typeof key !== 'string' || !/^[\w-]{8,64}$/.test(key))
    throw new BusinessError('Обновите страницу и повторите операцию', 'bad_request_key');
  return `${scope}:${actorId}:${key}`;
}

/**
 * Значение из списка допустимых (действие, решение) - иначе ошибка 422 с текстом для поля.
 * @template {string} T
 * @param {unknown} value
 * @param {readonly T[]} allowed
 * @param {string} field имя поля в ответе
 * @param {string} message текст ошибки
 * @returns {T}
 */
export function oneOf(value, allowed, field, message) {
  if (!allowed.includes(/** @type {T} */ (value))) throw new ValidationError({ [field]: message });
  return /** @type {T} */ (value);
}
