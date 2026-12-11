// Общие помощники интерфейса - отправка форм, ошибки в формах, подтверждение и сообщения вверху страницы.
import { ApiError } from './api.js';
import * as motion from './motion.js';

/** Значения полей формы объектом. Отмеченный флажок даёт 'on', у переключателей - выбранное значение. */
function formData(form) {
  const data = {};
  for (const [name, value] of new FormData(form).entries()) {
    if (typeof value === 'string') data[name] = value;
  }
  return data;
}

/** Убирает старые ошибки полей перед новой отправкой. */
function clearErrors(form) {
  form.querySelectorAll('[data-error]').forEach((el) => {
    el.hidden = true;
    el.textContent = '';
  });
  form
    .querySelectorAll('.field--error, .xfer__box--error')
    .forEach((el) => el.classList.remove('field--error', 'xfer__box--error'));
  const common = form.querySelector('[data-form-error]');
  if (common) {
    common.hidden = true;
    common.textContent = '';
  }
}

/**
 * Показывает ошибку сервера в форме. Ошибки полей встают под своими полями (элемент [data-error="имя"]),
 * а всё, чему места не нашлось, и общая ошибка - в [data-form-error] или сообщением вверху страницы.
 */
export function showErrors(form, error) {
  clearErrors(form);
  const fields = error.fields ?? {};
  let unplaced = Object.keys(fields).length === 0;
  for (const [name, message] of Object.entries(fields)) {
    const slot = form.querySelector(`[data-error="${name}"]`);
    if (slot) markField(form, name, slot, message);
    else unplaced = true;
  }
  if (unplaced && showCommonError(form, error)) return;
  // Курсор - в первое поле с ошибкой, чтобы сразу исправлять.
  form
    .querySelector('[data-error]:not([hidden])')
    ?.closest('.field, .xfer__box')
    ?.querySelector('input, select, textarea')
    ?.focus();
}

/** Текст ошибки под полем и красная рамка вокруг него. */
function markField(form, name, slot, message) {
  slot.textContent = message;
  slot.hidden = false;
  const box =
    slot.closest('.field, .xfer__box') ?? form.querySelector(`[name="${name}"]`)?.closest('.field, .xfer__box');
  if (!box) return;
  box.classList.add(box.classList.contains('xfer__box') ? 'xfer__box--error' : 'field--error');
}

/** Общая ошибка формы. Возвращает true, если у формы есть своё место для неё. */
function showCommonError(form, error) {
  const common = form.querySelector('[data-form-error]');
  if (!common) {
    showAlert(form.closest('main') ?? form.parentElement, 'error', error.message);
    return false;
  }
  common.textContent = error.fields?.common ?? error.message;
  common.hidden = false;
  return true;
}

/**
 * Подключает отправку формы через API. handler(data, form, submitter) вызывается с собранными значениями;
 * ошибки ApiError показываются в форме. Повторная отправка блокируется, пока идёт запрос (защита от двойного платежа).
 *
 * Необратимое действие - атрибут data-confirm="Закрыть карту?" у формы. Первое нажатие показывает строку
 * подтверждения с кнопками «Да» и «Отмена», запрос уходит только после «Да».
 *
 * Сессия - при ответе csrf токен обновляется (повторное нажатие пройдёт), при unauthorized приложение
 * ведёт на вход (событие session-lost обрабатывает маршрутизатор).
 */
export function bindForm(form, handler) {
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.sending) return;
    const button = event.submitter ?? form.querySelector('button[type="submit"], button:not([type])');
    if (form.dataset.confirm && !button?.hasAttribute('data-confirm-yes')) {
      askConfirm(form, button);
      return;
    }
    form.querySelector('.confirm-bar')?.remove();
    form.dataset.sending = '1';
    button?.classList.add('is-loading');
    motion.busy();
    clearErrors(form);
    try {
      await handler(formData(form), form, button);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === 'csrf' || error.code === 'unauthorized') {
        window.dispatchEvent(new CustomEvent('session-lost', { detail: { code: error.code } }));
      }
      if (error.code !== 'unauthorized') showErrors(form, error);
    } finally {
      delete form.dataset.sending;
      button?.classList.remove('is-loading');
      motion.done();
    }
  });
}

/** Строка подтверждения необратимого действия внутри формы. */
function askConfirm(form, button) {
  if (form.querySelector('.confirm-bar')) return;
  // Кнопка «Да» того же цвета, что и нажатая - зелёная для одобрения, красная для отказа и удаления.
  let tone = '';
  if (button?.classList.contains('btn--good')) tone = 'good';
  else if (button?.matches('.btn--bad, .text-bad')) tone = 'bad';
  const bar = document.createElement('div');
  bar.className = `confirm-bar${tone ? ` confirm-bar--${tone}` : ''}`;
  bar.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = form.dataset.confirm;
  const yes = document.createElement('button');
  yes.type = 'submit';
  yes.className = `btn btn--small${tone ? ` btn--${tone}` : ''}`;
  yes.dataset.confirmYes = '';
  // Если у нажатой кнопки было имя и значение (например, decision=approve), «Да» отправит их же.
  if (button?.name) {
    yes.name = button.name;
    yes.value = button.value;
  }
  yes.textContent = 'Да, подтверждаю';
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'btn btn--ghost btn--small btn--quiet';
  no.textContent = 'Отмена';
  no.addEventListener('click', () => {
    bar.remove();
    button?.focus();
  });
  bar.append(text, yes, no);
  form.append(bar);
  yes.focus();
}

/** Сообщение в начале страницы (container - элемент страницы, по умолчанию #content). */
export function showAlert(container, type, message) {
  const root = container ?? document.getElementById('content');
  root.querySelector(':scope > .alert[data-flash]')?.remove();
  const box = document.createElement('div');
  box.className = `alert alert--${type}`;
  box.setAttribute('role', type === 'error' ? 'alert' : 'status');
  box.dataset.flash = '1';
  box.textContent = message;
  root.prepend(box);
  box.scrollIntoView({ block: 'nearest' });
}

const FLASH_KEY = 'flash';

/** Сообщение, которое покажется на следующей открытой странице (после перехода). */
export function flash(type, message) {
  try {
    sessionStorage.setItem(FLASH_KEY, JSON.stringify({ type, message }));
  } catch {
    /* без хранилища сообщение не покажется */
  }
}

/** Забирает отложенное сообщение. */
export function takeFlash() {
  try {
    const value = sessionStorage.getItem(FLASH_KEY);
    sessionStorage.removeItem(FLASH_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

/** Привязывает к кнопкам [data-print] печать страницы. */
export function bindPrint(root) {
  root.querySelectorAll('[data-print]').forEach((button) => button.addEventListener('click', () => window.print()));
}
