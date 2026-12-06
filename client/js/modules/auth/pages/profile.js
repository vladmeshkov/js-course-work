import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash } from '../../../lib/ui.js';
import { avatar } from '../../../lib/avatar.js';
import { icon } from '../../../lib/icons.js';
import { dmy, dateTime } from '../../../lib/format.js';

const KYC = {
  submitted: ['Анкета подана', ''],
  in_review: ['Анкета на проверке', ''],
  verified: ['Личность подтверждена', 'tag--good'],
  rejected: ['Анкета отклонена', 'tag--bad']
};

/** Личный кабинет: данные учётной записи и анкеты, контакты, смена пароля, защита и последние входы. */
export default async function page({ navigate, refreshSession }) {
  const { account, client, logins } = await api.get('/profile');
  const fullName = client
    ? [client.lastName, client.firstName, client.patronymic].filter(Boolean).join(' ')
    : account.login;
  const [kycText, kycTone] = client ? (KYC[client.kycStatus] ?? KYC.submitted) : ['', ''];
  return {
    title: 'Личный кабинет',
    body: html`<section class="profile-hero">
  ${avatar({ login: account.login, lastName: client?.lastName, firstName: client?.firstName, size: 'xl' })}
  <div class="profile-hero__main">
    <h1 class="profile-hero__name">${fullName}</h1>
    <div class="profile-hero__meta">
      ${client ? html`<span>${icon('user', 16)}${account.login}</span>` : ''}
      <span>${icon('shield', 16)}${account.roleName}</span>
      <span>${icon('check', 16)}${client?.since ? `клиент с ${dmy(client.since)}` : `в системе с ${dmy(account.createdAt)}`}</span>
    </div>
  </div>
  <div class="profile-hero__tags">
    ${client ? html`<span class="tag ${kycTone}">${kycText}</span>` : ''}
    <span class="tag ${account.totpEnabled ? 'tag--good' : ''}">${account.totpEnabled ? '2FA включена' : '2FA выключена'}</span>
  </div>
</section>
<div class="with-aside">
<div class="stack">
  ${
    client
      ? html`<section class="tile">
    <h2 class="mb10">Личные данные</h2>
    <dl class="sum-list sum-list--plain">
      <div><dt>Фамилия, имя, отчество</dt><dd>${fullName}</dd></div>
      <div><dt>Дата рождения</dt><dd>${dmy(client.birthDate)}</dd></div>
      <div><dt>Паспорт и идентификационный номер</dt><dd>хранятся в зашифрованном виде</dd></div>
    </dl>
    <p class="muted2 small mt8 m0">Чтобы изменить ФИО или паспортные данные, обратитесь в отделение банка с паспортом.</p>
    <form class="form contacts-form" id="contacts-form" novalidate>
      <h3>Контакты</h3>
      <div class="form-row">
        <div class="field"><label for="phone">Телефон</label><input id="phone" name="phone" value="${client.phone}" autocomplete="tel" inputmode="tel">${errorSlot('phone')}</div>
        <div class="field"><label for="email">Электронная почта</label><input id="email" name="email" type="email" value="${client.email ?? ''}" autocomplete="email">${errorSlot('email')}</div>
      </div>
      ${formError()}
      <div><button class="btn btn--ghost" type="submit">Сохранить контакты</button></div>
    </form>
  </section>`
      : ''
  }
  <form class="tile form" id="login-form" novalidate>
    <h2>Логин для входа</h2>
    <p class="muted m0">Сейчас вы входите как <b>${account.login}</b>. После смены входите с новым логином, пароль остаётся прежним.</p>
    <div class="form-row">
      <div class="field"><label for="new-login">Новый логин</label><input id="new-login" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32"><span class="field__hint">3-32 символа: латинские строчные буквы, цифры, точка, дефис, подчёркивание</span>${errorSlot('login')}</div>
      <div class="field"><label for="login-password">Пароль для подтверждения</label><input id="login-password" name="password" type="password" autocomplete="current-password">${errorSlot('password')}</div>
    </div>
    ${formError()}
    <div><button class="btn btn--ghost" type="submit">Сменить логин</button></div>
  </form>
  <form class="tile form" id="password-form" novalidate>
    <h2>Смена пароля</h2>
    <div class="field"><label for="current">Текущий пароль</label><input id="current" name="current" type="password" autocomplete="current-password">${errorSlot('current')}</div>
    <div class="form-row">
      <div class="field"><label for="password">Новый пароль</label><input id="password" name="password" type="password" autocomplete="new-password"><span class="field__hint">Не короче 8 символов, буквы и цифры</span>${errorSlot('password')}</div>
      <div class="field"><label for="password2">Повторите новый пароль</label><input id="password2" name="password2" type="password" autocomplete="new-password">${errorSlot('password2')}</div>
    </div>
    ${formError()}
    <div><button class="btn" type="submit">Сменить пароль</button></div>
  </form>
</div>
<aside class="aside-card">
  <h2 class="aside-card__title">Последние входы</h2>
  ${
    logins.length
      ? html`<ul class="logins">${logins.map((l) => html`<li><span class="op-ico">${icon(l.result === 'success' ? 'check' : 'lock', 18)}</span><span><b>${dateTime(l.at)}</b><small>адрес ${l.ip || 'неизвестен'}</small></span></li>`)}</ul>`
      : html`<p class="muted m0">Входов ещё не было.</p>`
  }
  <p class="muted2 small m0">Если видите вход, который совершали не вы, смените пароль и включите двухфакторную защиту.</p>
  <nav class="aside-links">
    <a href="/security"><span><b>Безопасность</b><small>${account.totpEnabled ? 'Двухфакторная защита включена' : 'Включить вход с кодом'}</small></span>${icon('chevron', 18)}</a>
    <a href="/notifications"><span><b>Уведомления</b><small>${account.notifyEmail ? 'Дублируются на почту' : 'Только в интернет-банке'}</small></span>${icon('chevron', 18)}</a>
  </nav>
</aside>
</div>`,
    mount(root) {
      bindForm(root.querySelector('#contacts-form'), async (data) => {
        const result = await api.post('/profile/contacts', data);
        await refreshSession();
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
      bindForm(root.querySelector('#login-form'), async (data) => {
        const result = await api.post('/profile/login', data);
        await refreshSession();
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
      bindForm(root.querySelector('#password-form'), async (data) => {
        const result = await api.post('/profile/password', data);
        flash('success', result.message);
        await navigate('/profile', { replace: true });
      });
    }
  };
}
