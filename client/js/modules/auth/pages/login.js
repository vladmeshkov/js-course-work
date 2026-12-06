import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, formError } from '../../../lib/ui.js';
import { takeReturn } from '../../../lib/router.js';
import { icon } from '../../../lib/icons.js';

export default async function page({ navigate, refreshSession, session }) {
  if (session.user) return { redirect: session.user.roleCode === 'client' ? '/cabinet' : '/workplace' };
  return {
    title: 'Вход',
    body: html`<section class="auth auth--open">
  <div class="auth__side">
    <div class="auth__top">
      <h1>Ваши финансы под надёжной защитой</h1>
      <p class="auth__lead">Современный банк для ваших целей</p>
    </div>
    <div class="auth__links">
      <a href="/loans"><span class="auth__ico"><img src="/img/3d/card.webp" alt="" width="40" height="40"></span><span><b>Кредиты</b><small>На любые цели</small></span></a>
      <a href="/deposits"><span class="auth__ico"><img src="/img/3d/percent.webp" alt="" width="40" height="40"></span><span><b>Вклады</b><small>Стабильный доход</small></span></a>
    </div>
    <img class="auth__coin" src="/img/3d/coin-orbit.webp" alt="" width="642" height="392">
  </div>
  <div class="auth__panel">
    <div class="auth__card">
      <h2>Вход в интернет-банк</h2>
      <p class="muted mb20">Управляйте своими финансами в любое время и в любом месте</p>
      <form class="form" id="login-form">
        <div class="field">
          <label for="login">Логин</label>
          <span class="input-ico">${icon('user', 20)}<input id="login" name="login" autocomplete="username" placeholder="Ваш логин" required autofocus></span>
        </div>
        <div class="field">
          <div class="field__row"><label for="password">Пароль</label><button class="link-btn" type="button" id="pw-toggle" aria-controls="password">Показать</button></div>
          <span class="input-ico">${icon('lock', 20)}<input id="password" name="password" type="password" autocomplete="current-password" placeholder="Пароль" required></span>
        </div>
        ${formError()}
        <button class="btn btn--lg" type="submit">Войти &nbsp;→</button>
        <div class="auth__row"><a class="link" href="/forgot">Забыли пароль?</a><a class="link" href="/register">Стать клиентом</a></div>
        <a class="auth__guest" href="/">Продолжить как гость ${icon('chevron', 18)}</a>
      </form>
    </div>
  </div>
</section>
<div class="auth-foot">
  <span class="auth-foot__safe">${icon('shield', 22)}Ваши данные в безопасности</span>
  <div class="auth-foot__right">
    <nav class="auth-foot__links" aria-label="О банке"><a href="/info/about">О банке</a><a href="/info/contacts">Контакты</a><a href="/info/help">Помощь</a></nav>
    <span class="auth-foot__social" aria-label="Банк в соцсетях (учебный проект, страниц нет)">${icon('telegram', 20)}${icon('vk', 20)}${icon('youtube', 20)}</span>
  </div>
</div>`,
    mount(root) {
      const input = root.querySelector('#password');
      const toggle = root.querySelector('#pw-toggle');
      toggle.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggle.textContent = show ? 'Скрыть' : 'Показать';
      });
      bindForm(root.querySelector('#login-form'), async (data) => {
        const result = await api.post('/login', data);
        if (result.status === '2fa') return navigate('/login/2fa');
        await refreshSession();
        const back = takeReturn();
        if (back) return navigate(back, { replace: true });
        return navigate(result.welcome ? '/welcome' : result.home, { replace: true });
      });
    }
  };
}
