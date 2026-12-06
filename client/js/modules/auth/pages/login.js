import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, formError } from '../../../lib/ui.js';
import { takeReturn } from '../../../lib/router.js';
import { icon } from '../../../lib/icons.js';

/**
 * Вход. На широком экране страница повторяет макет 1309 x 737: фон макета (монета, город, волна) и элементы
 * в тех же координатах, всё масштабируется под окно без прокрутки (переменная --u в CSS, блок .ls).
 * На узком экране те же блоки идут друг за другом.
 */
export default async function page({ navigate, refreshSession, session }) {
  if (session.user) return { redirect: session.user.roleCode === 'client' ? '/cabinet' : '/workplace' };
  return {
    title: 'Вход',
    body: html`<section class="ls">
  <div class="ls__util">
    <a href="/rates">Курсы валют ${icon('down', 14)}</a>
    <button type="button" data-search>Поиск ${icon('search', 15)}</button>
    <span class="ls__sep"></span>
    <button type="button" data-theme-toggle aria-pressed="false">${icon('moon', 15)}<span data-theme-label>Тёмная тема</span></button>
    <span class="ls__sep"></span>
    <a class="ls__phone" href="tel:147">147</a>
  </div>
  <div class="ls__head">
    <a class="ls__logo" href="/"><img src="/img/emblem.png" alt="" width="50" height="50"><span>Талер<span>Банк</span></span></a>
    <nav class="ls__nav" aria-label="Основное меню"><a href="/deposits">Вклады</a><a href="/loans">Кредиты</a><a href="/rates">Курсы валют</a></nav>
    <a class="ls__btn ls__btn--ghost" href="/login" aria-current="page">Войти</a>
    <a class="ls__btn" href="/register">Стать клиентом</a>
  </div>
  <h1 class="ls__h1">Ваши финансы под надёжной защитой</h1>
  <p class="ls__lead">Современный банк<br>для ваших целей</p>
  <a class="ls__chip ls__chip--1" href="/loans"><span class="ls__chip-ico"><img src="/img/3d/card.webp" alt="" width="44" height="44"></span><b>Кредиты</b><small>На любые цели</small></a>
  <a class="ls__chip ls__chip--2" href="/deposits"><span class="ls__chip-ico"><img src="/img/3d/percent.webp" alt="" width="44" height="44"></span><b>Вклады</b><small>Стабильный доход</small></a>
  <form class="ls__card" id="login-form" novalidate>
    <h2 class="ls__title">Вход в интернет-банк</h2>
    <p class="ls__sub">Управляйте своими финансами в любое время и в любом месте</p>
    <label class="ls__label ls__label--login" for="login">Логин</label>
    <span class="ls__input ls__input--login">${icon('user', 18)}<input id="login" name="login" autocomplete="username" placeholder="admin" required autofocus></span>
    <label class="ls__label ls__label--pass" for="password">Пароль</label>
    <button class="ls__show" type="button" id="pw-toggle" aria-controls="password">Показать</button>
    <span class="ls__input ls__input--pass">${icon('lock', 18)}<input id="password" name="password" type="password" autocomplete="current-password" placeholder="••••••••" required></span>
    <button class="ls__go" type="submit">Войти <span aria-hidden="true">→</span></button>
    <a class="ls__forgot" href="/forgot">Забыли пароль?</a>
    <a class="ls__reg" href="/register">Стать клиентом</a>
    <span class="ls__line"></span>
    <a class="ls__guest" href="/">Продолжить как гость ${icon('down', 16)}</a>
    <div class="ls__err">${formError()}</div>
  </form>
  <div class="ls__safe">${icon('shield', 22)}Ваши данные в безопасности</div>
  <nav class="ls__foot" aria-label="О банке">
    <span class="ls__sep"></span>
    <a href="/info/about">О банке</a><a href="/info/contacts">Контакты</a><a href="/info/help">Помощь</a>
    <span class="ls__sep"></span>
    <span class="ls__social" title="Учебный проект: страниц в соцсетях нет">${icon('telegram', 17)}${icon('vk', 17)}${icon('youtube', 17)}</span>
  </nav>
</section>`,
    mount(root) {
      window.talerTheme?.sync();
      root
        .querySelector('[data-search]')
        .addEventListener('click', () => document.getElementById('search-toggle')?.click());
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
