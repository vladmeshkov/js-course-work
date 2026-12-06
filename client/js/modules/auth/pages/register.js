import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, formError, flash } from '../../../lib/ui.js';
import { asideCard } from '../../../lib/aside.js';

/**
 * Поле анкеты. Обязательное помечается звёздочкой, необязательное - подписью.
 * @param {string} name
 * @param {string} label
 * @param {{ type?: string, hint?: string, autocomplete?: string, optional?: boolean }} [opts]
 */
function field(name, label, { type = 'text', hint = '', autocomplete = '', optional = false } = {}) {
  return html`<div class="field">
    <label for="${name}">${label}${optional ? html` <span class="field__opt">необязательно</span>` : html`<span class="field__req" aria-hidden="true">*</span>`}</label>
    <input id="${name}" name="${name}" type="${type}"${autocomplete ? html` autocomplete="${autocomplete}"` : ''}${optional ? '' : html` required aria-required="true"`}>
    ${hint ? html`<span class="field__hint">${hint}</span>` : ''}
    ${errorSlot(name)}
  </div>`;
}

export default async function page({ navigate }) {
  return {
    title: 'Стать клиентом',
    body: html`<h1 class="h-ico"><img src="/img/3d/laptop.webp" alt="" width="64" height="64">Стать клиентом</h1>
<p class="muted m0 measure">Заполните анкету. Сотрудник банка проверит данные, после этого вам откроют первый счёт.</p>
<div class="with-aside">
<form class="tile form reg-form" id="register-form" novalidate>
  <p class="reg-form__legend"><span class="field__req" aria-hidden="true">*</span> обязательные поля</p>
  <fieldset class="reg-form__part">
    <legend>Личные данные</legend>
    <div class="form-row form-row--3">
      ${field('lastName', 'Фамилия', { autocomplete: 'family-name' })}
      ${field('firstName', 'Имя', { autocomplete: 'given-name' })}
      ${field('patronymic', 'Отчество', { autocomplete: 'additional-name', optional: true })}
    </div>
    <div class="form-row form-row--3">
      ${field('birthDate', 'Дата рождения', { type: 'date', autocomplete: 'bday' })}
      ${field('passport', 'Серия и номер паспорта', { hint: 'Например MC1234567' })}
      ${field('idNumber', 'Идентификационный номер', { hint: 'Например 3010590A001PB4' })}
    </div>
  </fieldset>
  <fieldset class="reg-form__part">
    <legend>Контакты</legend>
    <div class="form-row">
      ${field('phone', 'Телефон', { type: 'tel', autocomplete: 'tel', hint: 'В формате +375291234567' })}
      ${field('email', 'Электронная почта', { type: 'email', autocomplete: 'email', optional: true, hint: 'Для уведомлений и кодов' })}
    </div>
  </fieldset>
  <fieldset class="reg-form__part">
    <legend>Доступ в кабинет</legend>
    <div class="form-row form-row--3">
      ${field('login', 'Логин', { autocomplete: 'username', hint: 'Латиница, цифры, точка, дефис, подчёркивание' })}
      ${field('password', 'Пароль', { type: 'password', autocomplete: 'new-password', hint: 'От 8 символов, буквы и цифры' })}
      ${field('passwordRepeat', 'Повторите пароль', { type: 'password', autocomplete: 'new-password' })}
    </div>
  </fieldset>
  ${formError()}
  <div class="reg-form__foot"><button class="btn btn--lg" type="submit">Отправить заявку</button><span class="muted2 small">Отправляя анкету, вы соглашаетесь на обработку персональных данных.</span></div>
</form>
${asideCard({
  img: '/img/3d/laptop.webp',
  heading: 'Как это работает',
  tips: [
    ['user', 'Анкета', 'Около 5 минут, нужен только паспорт.'],
    ['shield', 'Проверка', 'Сотрудник банка сверит данные в течение рабочего дня.'],
    ['wallet', 'Счёт', 'Счёт в BYN откроется автоматически, карту можно выпустить сразу.'],
    ['lock', 'Защита данных', 'Паспорт и идентификационный номер хранятся в зашифрованном виде.']
  ]
})}
</div>`,
    mount(root) {
      bindForm(root.querySelector('#register-form'), async (data) => {
        const result = await api.post('/register', data);
        flash('success', result.message);
        await navigate('/login');
      });
    }
  };
}
