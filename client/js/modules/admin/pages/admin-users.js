import { api, query } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { stamp } from '../admin-ui.js';
import { avatarOf } from '../../../lib/avatar.js';

/** Строка списка пользователей: состояние, меню роли и подтверждение блокировки. */
function userRow(u, me, staffRoles) {
  const active = u.status === 'active' && !u.locked_until;
  // временная блокировка после неудачных попыток входа снимается сама по истечении срока
  const state =
    u.status !== 'active' ? 'Заблокирован' : u.locked_until ? `Вход закрыт до ${stamp(u.locked_until)}` : 'Активен';
  return {
    id: u.id,
    role_name: u.role_name,
    avatar: avatarOf({ login: u.login, lastName: u.last_name, firstName: u.first_name }),
    name: u.last_name ? u.last_name + ' ' + u.first_name : u.login,
    info: `${u.login}, ${u.last_login_at ? 'вход ' + stamp(u.last_login_at) : 'не входил'}`,
    isMe: u.id === me,
    roleMenu: u.role_code !== 'client' && u.id !== me,
    roleItems: staffRoles.map((r) => ({
      name: r.name,
      code: r.code,
      userId: u.id,
      isCurrent: r.code === u.role_code,
      checked: r.code === u.role_code ? 'true' : 'false'
    })),
    tagClass: `tag ${active ? 'tag--good' : 'tag--bad'}`,
    state,
    formId: `u${u.id}`,
    action: active ? 'block' : 'unblock',
    actionText: active ? 'Заблокировать' : 'Разблокировать',
    toggleClass: `btn btn--ghost btn--small ${active ? 'btn--bad' : 'btn--good'} user-row__btn`,
    submitClass: `btn btn--small ${active ? 'btn--bad' : 'btn--good'}`,
    confirmText: active
      ? 'Пользователь не сможет войти и выполнять операции.'
      : 'Пользователь снова сможет войти в кабинет.'
  };
}

export default async function page({ session, query: params, navigate }) {
  const q = params.q ?? '';
  const role = params.role ?? '';
  const [{ users, roles }, v] = await Promise.all([
    api.get('/admin/users', { q, role }),
    view(import.meta.url, 'admin-users.html')
  ]);
  const me = session.user.id;
  const staffRoles = roles.filter((r) => r.code !== 'client');
  const address = location.pathname + location.search;
  return {
    title: 'Пользователи',
    body: v.render({
      summary: `Всего ${users.length}, заблокировано ${users.filter((u) => u.status !== 'active' || u.locked_until).length}`,
      q,
      role,
      allCurrent: !role ? 'page' : 'false',
      allHref: `/admin/users${query({ q })}`,
      roleChips: roles.map((r) => ({
        name: r.name,
        current: r.code === role ? 'page' : 'false',
        href: `/admin/users${query({ role: r.code, q })}`
      })),
      users: users.map((u) => userRow(u, me, staffRoles)),
      staffRoles
    }),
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
