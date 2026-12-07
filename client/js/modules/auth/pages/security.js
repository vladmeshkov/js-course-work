import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash, showAlert } from '../../../lib/ui.js';
import { asideCard } from '../../../lib/aside.js';
import { takeCodes } from '../recovery-codes.js';

export default async function page({ session, navigate, refreshSession }) {
  const { locked, left, mail } = await api.get('/security');
  const recoveryCodes = takeCodes();
  const user = session.user;
  return {
    title: 'Безопасность',
    body: html`<h1 class="h-ico"><img src="/img/3d/shield.webp" alt="" width="64" height="64">Безопасность</h1>
<div class="with-aside">
<div class="stack">
${
  recoveryCodes
    ? html`<section class="tile tile--soft">
  <h2 class="mb10">Резервные коды</h2>
  <p class="m0 mb10">Сохраните их в надёжном месте. Каждый код подходит один раз, если не будет доступа к приложению. Больше они показаны не будут.</p>
  <div class="codes">${recoveryCodes.map((c) => html`<span>${c}</span>`)}</div>
</section>`
    : ''
}
<section class="tile">
  <div class="between">
    <div><h2>Двухфакторная защита</h2><p class="muted m0">При входе кроме пароля нужен код из приложения-аутентификатора (Google Authenticator, Яндекс Ключ, Aegis и др.).</p></div>
    <span class="tag${user.totpEnabled ? ' tag--good' : ''}">${user.totpEnabled ? 'Включена' : 'Выключена'}</span>
  </div>
  ${
    !user.totpEnabled
      ? html`<div class="mt10"><a class="btn" href="/security/2fa/setup">Включить</a></div>`
      : html`<p class="muted2 small">Неиспользованных резервных кодов: ${left}</p>
      ${
        locked
          ? html`<div class="alert alert--info mt10">Для сотрудников банка двухфакторная защита обязательна, отключить её нельзя.</div>`
          : html`<form class="form w420" id="disable-form" novalidate>
      <h2>Отключить</h2>
      <div class="field"><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password">${errorSlot('password')}</div>
      <div class="field"><label for="code">Код из приложения</label><input id="code" name="code" autocomplete="one-time-code" maxlength="12">${errorSlot('code')}</div>
      ${formError()}
      <div><button class="btn btn--ghost btn--bad" type="submit">Отключить защиту</button></div>
    </form>`
      }`
  }
</section>
${
  user.roleCode === 'client'
    ? html`<section class="tile">
  <h2 class="mb10">Письма на почту</h2>
  ${
    !mail.enabled
      ? html`<p class="muted m0">Отправка писем в этой установке не настроена: коды подтверждения показываются на странице.</p>`
      : !mail.email
        ? html`<p class="muted m0">В вашей анкете не указана электронная почта, поэтому письма отправлять некуда.</p>`
        : html`<p class="muted m0">Коды подтверждения операций приходят на адрес <b>${mail.email}</b>. Остальные уведомления можно дублировать на почту.</p>
    <label class="switch-row" id="email-form">
      <span><b>Дублировать уведомления на почту</b><small>Платежи, переводы, решения по заявкам, напоминания</small></span>
      <span class="switch"><input type="checkbox" name="enabled" role="switch"${user.notifyEmail ? ' checked' : ''}><i></i></span>
    </label>`
  }
</section>`
    : ''
}
</div>
${asideCard({
  heading: 'Как защитить доступ',
  tips: [
    ['lock', 'Надёжный пароль', 'Не короче 8 символов, не совпадает с паролями от других сайтов.'],
    ['phone', 'Код из приложения', 'Даже узнав пароль, злоумышленник не войдёт без вашего телефона.'],
    ['receipt', 'Резервные коды', 'Храните их отдельно от телефона: они нужны, если телефон потерян.'],
    ['shield', 'Банк не звонит за кодом', 'Сотрудники никогда не спрашивают пароль и коды подтверждения.']
  ],
  links: [
    ['/notifications', 'Уведомления', 'Входы и операции по счетам'],
    ['/info/help', 'Помощь', 'Если не получается войти']
  ]
})}
</div>`,
    mount(root) {
      bindForm(root.querySelector('#disable-form'), async (data) => {
        const result = await api.post('/security/2fa/disable', data);
        await refreshSession();
        flash('success', result.message);
        await navigate('/security', { replace: true });
      });
      const email = root.querySelector('#email-form');
      email?.querySelector('input').addEventListener('change', async (event) => {
        const input = event.target;
        try {
          const result = await api.post('/security/email', { enabled: input.checked });
          await refreshSession();
          showAlert(root, 'success', result.message);
        } catch (error) {
          // запрос не прошёл: переключатель возвращается в прежнее положение
          input.checked = !input.checked;
          showAlert(root, 'error', error.message ?? 'Не удалось сохранить настройку');
        }
      });
    }
  };
}
