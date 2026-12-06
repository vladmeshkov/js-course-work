import { html } from '../../../lib/html.js';
import { api, query } from '../../../lib/api.js';
import { bindForm, crumbs, errorSlot, formError, flash, emptyState } from '../../../lib/ui.js';
import { stamp } from '../admin-ui.js';
import { icon } from '../../../lib/icons.js';
import { avatar } from '../../../lib/avatar.js';

export default async function page({ session, query: params, navigate }) {
  const q = params.q ?? '';
  const role = params.role ?? '';
  const { users, roles } = await api.get('/admin/users', { q, role });
  const me = session.user.id;
  const staffRoles = roles.filter((r) => r.code !== 'client');
  const address = location.pathname + location.search;
  return {
    title: 'Пользователи',
    body: html`${crumbs([['Администрирование', '/workplace'], 'Пользователи'])}
<div class="q-head"><h1>Пользователи</h1><div class="muted">Всего ${users.length}, заблокировано ${users.filter((u) => u.status !== 'active' || u.locked_until).length}</div></div>
<form class="panel search" id="search-form" role="search">
  <input name="q" value="${q}" placeholder="Фамилия или логин" aria-label="Поиск пользователя">
  <input type="hidden" name="role" value="${role}">
  <div class="chips">
    <a class="chip" aria-current="${!role ? 'page' : 'false'}" href="/admin/users${query({ q })}">Все</a>
    ${roles.map((r) => html`<a class="chip" aria-current="${r.code === role ? 'page' : 'false'}" href="/admin/users${query({ role: r.code, q })}">${r.name}</a>`)}
  </div>
</form>
<section class="panel user-list">
  ${users.length ? '' : emptyState('magnifier', 'Никого не нашли. Проверьте фамилию или смените роль.')}
  ${users.map((u) => {
    const active = u.status === 'active' && !u.locked_until;
    // временная блокировка после неудачных попыток входа снимается сама по истечении срока
    const state =
      u.status !== 'active' ? 'Заблокирован' : u.locked_until ? `Вход закрыт до ${stamp(u.locked_until)}` : 'Активен';
    return html`<div class="user-item">
      <div class="account user-row">
        ${avatar({ login: u.login, lastName: u.last_name, firstName: u.first_name })}
        <div class="user-row__main"><div class="account__title">${u.last_name ? u.last_name + ' ' + u.first_name : u.login}</div>
          <div class="account__iban">${u.login}, ${u.last_login_at ? 'вход ' + stamp(u.last_login_at) : 'не входил'}</div></div>
        ${
          u.role_code !== 'client' && u.id !== me
            ? html`<div class="role-menu user-row__role">
          <button class="role-menu__btn" type="button" aria-haspopup="menu" aria-expanded="false" data-role-menu="${u.id}"><span>${u.role_name}</span>${icon('down', 16)}</button>
          <div class="role-menu__list" role="menu" aria-label="Роль сотрудника" hidden>
            ${staffRoles.map((r) => html`<button class="role-menu__item" type="button" role="menuitemradio" aria-checked="${r.code === u.role_code ? 'true' : 'false'}" data-set-role="${u.id}" data-code="${r.code}">${r.name}${r.code === u.role_code ? icon('check', 16) : ''}</button>`)}
          </div>
        </div>`
            : html`<span class="user-row__role">${u.role_name}</span>`
        }
        <span class="user-row__status"><span class="tag ${active ? 'tag--good' : 'tag--bad'}">${state}</span></span>
        ${
          u.id !== me
            ? html`<button class="btn btn--ghost btn--small ${active ? 'btn--bad' : 'btn--good'} user-row__btn" type="button" data-confirm-toggle="u${u.id}">${active ? 'Заблокировать' : 'Разблокировать'}</button>`
            : html`<span class="muted2 user-row__btn">это вы</span>`
        }
      </div>
      ${
        u.id !== me
          ? html`<form class="user-confirm" id="u${u.id}" data-block="${u.id}" data-action="${active ? 'block' : 'unblock'}" hidden>
        <span>${active ? 'Пользователь не сможет войти и выполнять операции.' : 'Пользователь снова сможет войти в кабинет.'}</span>
        <span class="user-confirm__btns"><button class="btn btn--small ${active ? 'btn--bad' : 'btn--good'}" type="submit">${active ? 'Заблокировать' : 'Разблокировать'}</button><button class="btn btn--ghost btn--small btn--quiet" type="button" data-confirm-cancel="u${u.id}">Отмена</button></span>
      </form>`
          : ''
      }
    </div>`;
  })}
</section>
<form class="panel form w640" id="create-form" novalidate>
  <h2>Добавить сотрудника</h2>
  <div class="field"><label for="login">Логин</label><input id="login" name="login" autocomplete="off">${errorSlot('login')}</div>
  <div class="field"><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="new-password">${errorSlot('password')}</div>
  <div class="field"><label for="roleCode">Роль</label><select id="roleCode" name="roleCode">${staffRoles.map((r) => html`<option value="${r.code}">${r.name}</option>`)}</select>${errorSlot('roleCode')}</div>
  ${formError()}
  <div><button class="btn" type="submit">Добавить</button></div>
</form>`,
    mount(root) {
      root.querySelector('#search-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        navigate(`/admin/users${query({ q: form.q.value.trim(), role: form.role.value })}`);
      });
      // раскрытие и скрытие подтверждения блокировки; обработчик висит на списке, который заменяется
      // при каждом показе страницы (на постоянном root обработчики копились бы)
      const refresh = () => navigate(address, { replace: true });
      const list = root.querySelector('.user-list');
      const closeMenus = (except) =>
        list.querySelectorAll('.role-menu__btn[aria-expanded="true"]').forEach((btn) => {
          if (btn === except) return;
          btn.setAttribute('aria-expanded', 'false');
          btn.nextElementSibling.hidden = true;
        });
      // меню роли закрывается, когда фокус уходит за его пределы, и по Escape
      list.addEventListener('focusout', (event) => {
        const menu = event.target.closest('.role-menu');
        if (menu && !menu.contains(event.relatedTarget)) closeMenus();
      });
      list.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeMenus();
      });
      list.addEventListener('click', async (event) => {
        const toggle = event.target.closest('[data-role-menu]');
        if (toggle) {
          const opened = toggle.getAttribute('aria-expanded') === 'true';
          closeMenus(toggle);
          toggle.setAttribute('aria-expanded', String(!opened));
          toggle.nextElementSibling.hidden = opened;
          if (!opened) toggle.nextElementSibling.querySelector('[aria-checked="true"]')?.focus();
          return;
        }
        const item = event.target.closest('[data-set-role]');
        if (item) {
          closeMenus();
          if (item.getAttribute('aria-checked') === 'true') return;
          try {
            const result = await api.post(`/admin/users/${item.dataset.setRole}/role`, { roleCode: item.dataset.code });
            flash('success', result.message);
            await refresh();
          } catch (error) {
            flash('error', error.message ?? 'Не удалось сменить роль');
            await refresh();
          }
          return;
        }
        const open = event.target.closest('[data-confirm-toggle]');
        const cancel = event.target.closest('[data-confirm-cancel]');
        if (open) {
          const f = root.querySelector(`#${open.dataset.confirmToggle}`);
          if (f) f.hidden = !f.hidden;
        }
        if (cancel) {
          const f = root.querySelector(`#${cancel.dataset.confirmCancel}`);
          if (f) f.hidden = true;
        }
      });
      root.querySelectorAll('[data-block]').forEach((form) =>
        bindForm(form, async () => {
          const result = await api.post(`/admin/users/${form.dataset.block}/block`, { action: form.dataset.action });
          flash('success', result.message);
          await refresh();
        })
      );
      bindForm(root.querySelector('#create-form'), async (data) => {
        const result = await api.post('/admin/users', data);
        flash('success', result.message);
        await refresh();
      });
    }
  };
}
