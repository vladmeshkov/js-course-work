// Общие части страниц перевода - шапка с вкладками видов перевода и экран подтверждения кодом.
import { view } from '../../lib/view.js';
import { iconRef } from '../../lib/icons.js';
import { api, ApiError } from '../../lib/api.js';
import { bindForm, flash, showAlert } from '../../lib/ui.js';
import { formatAmount } from '../../lib/format.js';

const MODES = [
  ['client', 'Клиенту банка', '/transfers/new?kind=client', 'transfer'],
  ['own', 'Между своими счетами', '/transfers/new?kind=own', 'swap'],
  ['interbank', 'В другой банк', '/transfers/interbank', 'out']
];

/** Разметка шапки и страницы подтверждения (xfer-ui.html). */
export const loadXfer = () => view(import.meta.url, 'xfer-ui.html');

/**
 * Данные общей шапки страниц перевода для шаблона head.
 * @param {'client'|'own'|'interbank'} mode
 * @param {string} title
 * @param {string[]} perks
 */
export function headData(mode, title, perks) {
  return {
    img: `/img/3d/${mode === 'interbank' ? 'two-banks' : 'phone-wifi'}.webp`,
    title,
    perks,
    modes: MODES.map(([key, label, href, ico]) => ({
      current: key === mode ? 'page' : 'false',
      href,
      icon: iconRef(ico),
      label
    }))
  };
}

/**
 * Страница подтверждения перевода кодом из письма - клиенту, между своими счетами и в другой банк.
 * Под полем кода идёт обратный отсчёт срока кода и число оставшихся попыток.
 * В p лежат details - строки описания перевода, base - адрес API перевода,
 * statusUrl - откуда перечитать срок и попытки, done - куда перейти после подтверждения,
 * cancelled - куда перейти после отмены.
 * @param {{amount:number, currency:string, details:string[], code:{secondsLeft:number, attemptsLeft:number}|null,
 *   demoCode?:string, base:string, statusUrl:string, done:(result:any) => string, cancelled:string}} p
 * @param {{navigate:Function, refreshSession:Function}} ctx
 */
export async function confirmPage(
  { amount, currency, details, code, demoCode, base, statusUrl, done, cancelled },
  { navigate, refreshSession }
) {
  return {
    title: 'Подтверждение перевода',
    body: (await loadXfer()).part('confirm', { amount: formatAmount(amount), currency, details, demoCode }),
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

/** Минуты и секунды, например «4:05». */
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
  // обратный отсчёт до конца действия кода
  const render = () => {
    // со страницы ушли - таймер больше не нужен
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
  // после повторной отправки кода отсчёт начинается заново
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
