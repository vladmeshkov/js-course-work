// Запросы к JSON API сервера.
// Токен CSRF приходит от GET /api/session и уходит в заголовке каждого запроса, который меняет данные:
// так чужой сайт не сможет отправить форму от имени пользователя.

let csrfToken = '';
// Был ли успешный запрос, который меняет данные. Тогда у колокольчика в шапке нужно обновить счётчик.
let changed = false;

/** Менялись ли данные с прошлой проверки. Флаг при этом сбрасывается. */
export function takeChanged() {
  const value = changed;
  changed = false;
  return value;
}

/** Токен CSRF приходит с сессией и уходит в заголовке каждого изменяющего запроса. */
export function setCsrfToken(token) {
  csrfToken = token;
}

/** Ошибка API - status, code и fields (сообщения по полям формы). */
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? 'Не удалось выполнить запрос');
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error?.code ?? 'error';
    this.fields = body?.error?.fields ?? {};
  }
}

/** Общий запрос к API. Ошибку сервера превращает в ApiError. */
async function request(method, url, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin'
    });
  } catch {
    throw new ApiError(0, {
      error: { message: 'Нет связи с сервером. Проверьте подключение и повторите', code: 'network' }
    });
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* ответ не JSON */
  }
  if (!response.ok) throw new ApiError(response.status, data);
  if (method !== 'GET') changed = true;
  return data;
}

/** Строка запроса из объекта параметров (пустые значения пропускаются). */
export function query(params = {}) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== null && value !== '') q.set(key, value);
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const api = {
  get: (url, params) => request('GET', `/api${url}${query(params)}`),
  post: (url, body = {}) => request('POST', `/api${url}`, body),
  put: (url, body = {}) => request('PUT', `/api${url}`, body),
  delete: (url) => request('DELETE', `/api${url}`)
};

/**
 * Ключ повтора для денежной формы. Если после сбоя сети форму отправят ещё раз с тем же ключом,
 * сервер узнает операцию и не проведёт её дважды.
 * crypto.getRandomValues работает и по HTTP, а randomUUID - только по HTTPS.
 */
export function requestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
