import { html } from '../../lib/html.js';
import { icon } from '../../lib/icons.js';
import { api, ApiError } from '../../lib/api.js';
import { bindForm, flash, formError, showAlert } from '../../lib/ui.js';
import { formatAmount } from '../../lib/format.js';
import { demoCodeNote } from '../../lib/account-ui.js';

const MODES = [
  ['client', 'Клиенту банка', '/transfers/new?kind=client', 'transfer'],
  ['own', 'Между своими счетами', '/transfers/new?kind=own', 'swap'],
  ['interbank', 'В другой банк', '/transfers/interbank', 'out']
];

/**
 * Общая шапка страниц перевода: заголовок, преимущества и выбор вида перевода.
 * @param {'client'|'own'|'interbank'} mode
 * @param {string} title
 * @param {string[]} perks
 */
export function xferHead(mode, title, perks) {
  return html`<div class="xfer-head">
  <h1 class="h-ico"><img src="/img/3d/${mode === 'interbank' ? 'two-banks' : 'phone-wifi'}.webp" alt="" width="64" height="64">${title}</h1>
  <div class="chips perks">${perks.map((p) => html`<span class="chip">${icon('check', 16)}${p}</span>`)}</div>
  <nav class="xfer-tabs" aria-label="Вид перевода">${MODES.map(
    ([key, label, href, ico]) =>
      html`<a class="xfer-tabs__item" aria-current="${key === mode ? 'page' : 'false'}" href="${href}">${icon(ico, 20)}${label}</a>`
  )}</nav>
</div>`;
}

/**
 * Страница подтверждения перевода кодом из письма (перевод клиенту, между своими и в другой банк).
 * Под полем кода идёт обратный отсчёт срока действия кода и число оставшихся попыток.
 * @param {{amount:number, currency:string, details:any, code:{secondsLeft:number, attemptsLeft:number}|null,
 *   demoCode?:string, base:string, statusUrl:string, done:(result:any) => string, cancelled:string}} p
 *   base - адрес API перевода, statusUrl - откуда перечитать срок и попытки, done - куда перейти после подтверждения
 * @param {{navigate:Function, refreshSession:Function}} ctx
 */
export function confirmPage(
  { amount, currency, details, code, demoCode, base, statusUrl, done, cancelled },
  { navigate, refreshSession }
) {
  return {
    title: 'Подтверждение перевода',
    body: html`<h1 class="h-ico"><img src="/img/3d/envelope.webp" alt="" width="64" height="64">Подтвердите перевод</h1>
<form class="tile form w640" id="confirm-form" novalidate>
  <div>
    <div class="muted2">Сумма</div>
    <div class="balance-big balance-mid">${formatAmount(amount)} <small class="muted unit unit--sm">${currency}</small></div>
  </div>
  <div class="muted">${details}</div>
  <div class="field">
    <label for="code">Код из письма</label>
    <input class="otp-input" id="code" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" autofocus>
    <span class="field__hint" id="code-timer" aria-live="polite"></span>
  </div>
  ${demoCodeNote(demoCode)}
  ${formError()}
  <div class="actions">
    <button class="btn btn--lg btn--good" type="submit">Подтвердить</button>
    <button class="btn btn--ghost btn--bad" type="button" id="cancel">Отменить</button>
  </div>
</form>`,
    mount(root) {
      root.querySelector('#code')?.focus();
      const timer = codeTimer(root, code);
      bindForm(root.querySelector('#confirm-form'), async (data) => {
        let result;
        try {
          result = await api.post(`${base}/confirm`, data);
        } catch (error) {
          // после неверного кода срок и число попыток перечитываются с сервера
          if (error instanceof ApiError) timer.update((await api.get(statusUrl).catch(() => ({}))).code ?? null);
          throw error;
        }
        await refreshSession();
        flash('success', result.message);
        await navigate(done(result));
      });
      const cancel = root.querySelector('#cancel');
      cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        try {
          const result = await api.post(`${base}/cancel`);
          await refreshSession();
          flash('info', result.message);
          await navigate(cancelled);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          cancel.disabled = false;
          showAlert(root, 'error', error.message);
        }
      });
    }
  };
}

/** «4:05»: минуты и секунды. */
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * Обратный отсчёт срока кода под полем ввода. Когда срок истёк или попытки кончились, кнопка «Подтвердить»
 * отключается и клиенту предлагается отменить перевод и оформить его заново.
 */
function codeTimer(root, initial) {
  const out = root.querySelector('#code-timer');
  const submit = root.querySelector('#confirm-form button[type="submit"]');
  let deadline = 0;
  let attempts = 0;
  let tick = null;
  const render = () => {
    if (!out.isConnected) return clearInterval(tick);
    const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    if (!left || attempts <= 0) {
      clearInterval(tick);
      submit.disabled = true;
      out.textContent = 'Код больше не действует. Отмените перевод и оформите его заново.';
      return;
    }
    out.textContent = `Код действует ещё ${clock(left)}, осталось попыток: ${attempts}`;
  };
  const update = (status) => {
    clearInterval(tick);
    deadline = status ? Date.now() + status.secondsLeft * 1000 : 0;
    attempts = status ? status.attemptsLeft : 0;
    render();
    if (deadline) tick = setInterval(render, 1000);
  };
  update(initial);
  return { update };
}
