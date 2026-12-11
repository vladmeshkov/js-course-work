import { dateTime } from '../../../lib/format.js';
import { api, query } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { avatarOf } from '../../../lib/avatar.js';
import { CLIENT_ROLE } from '../../../lib/session.js';

/** Состояние учётной записи. Временная блокировка после неудачных входов снимается сама, поэтому показываем срок. */
function stateText(u) {
  if (u.status !== 'active') return 'Заблокирован';
  if (u.locked_until) return `Вход закрыт до ${dateTime(u.locked_until)}`;
  return 'Активен';
}

/** Строка списка пользователей - состояние, меню роли и подтверждение блокировки. */
function userRow(u, me, staffRoles) {
  const active = u.status === 'active' && !u.locked_until;
  return {
    id: u.id,
    role_name: u.role_name,
    avatar: avatarOf({ login: u.login, lastName: u.last_name, firstName: u.first_name }),
    name: u.last_name ? u.last_name + ' ' + u.first_name : u.login,
    info: `${u.login}, ${u.last_login_at ? 'вход ' + dateTime(u.last_login_at) : 'не входил'}`,
    isMe: u.id === me,
    roleMenu: u.role_code !== CLIENT_ROLE && u.id !== me,
    roleItems: staffRoles.map((r) => ({
      name: r.name,
      code: r.code,
      userId: u.id,
      isCurrent: r.code === u.role_code,
      checked: r.code === u.role_code ? 'true' : 'false'
    })),
    tagClass: `tag ${active ? 'tag--good' : 'tag--bad'}`,
    state: stateText(u),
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

/** Пользователи - поиск, фильтр по роли, смена роли сотрудника, блокировка и создание учётной записи. */
export default async function page({ session, query: params, navigate }) {
  const q = params.q ?? '';
  const role = params.role ?? '';
  const [{ users, roles }, v] = await Promise.all([
    api.get('/admin/users', { q, role }),
    view(import.meta.url, 'admin-users.html')
  ]);
  const me = session.user.id;
  const staffRoles = roles.filter((r) => r.code !== CLIENT_ROLE);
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
      const refresh = () => navigate(address, { replace: true });
      const list = root.querySelector('.user-list');

      // Меню роли - открыто одно за раз, закрывается по Escape и когда фокус уходит за его пределы.
      const closeMenus = (except) =>
        list.querySelectorAll('.role-menu__btn[aria-expanded="true"]').forEach((btn) => {
          if (btn === except) return;
          btn.setAttribute('aria-expanded', 'false');
          btn.nextElementSibling.hidden = true;
        });
      const toggleMenu = (toggle) => {
        const opened = toggle.getAttribute('aria-expanded') === 'true';
        closeMenus(toggle);
        toggle.setAttribute('aria-expanded', String(!opened));
        toggle.nextElementSibling.hidden = opened;
        if (!opened) toggle.nextElementSibling.querySelector('[aria-checked="true"]')?.focus();
      };
      // смена роли из меню, роль ту же самую повторно не отправляем
      const setRole = async (item) => {
        closeMenus();
        if (item.getAttribute('aria-checked') === 'true') return;
        try {
          const result = await api.post(`/admin/users/${item.dataset.setRole}/role`, { roleCode: item.dataset.code });
          flash('success', result.message);
        } catch (error) {
          flash('error', error.message ?? 'Не удалось сменить роль');
        }
        await refresh();
      };
      // Строка подтверждения блокировки под кнопкой - её показывает и прячет обработчик клика ниже.
      const confirmRow = (id) => root.querySelector(`#${id}`);

      list.addEventListener('focusout', (event) => {
        const menu = event.target.closest('.role-menu');
        if (menu && !menu.contains(event.relatedTarget)) closeMenus();
      });
      list.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeMenus();
      });
      // Один обработчик на весь список (делегирование) - список перерисовывается целиком при каждом показе.
      list.addEventListener('click', (event) => {
        const t = event.target;
        const toggle = t.closest('[data-role-menu]');
        const item = t.closest('[data-set-role]');
        const open = t.closest('[data-confirm-toggle]');
        const cancel = t.closest('[data-confirm-cancel]');
        if (toggle) toggleMenu(toggle);
        else if (item) setRole(item);
        else if (open) {
          const row = confirmRow(open.dataset.confirmToggle);
          if (row) row.hidden = !row.hidden;
        } else if (cancel) {
          const row = confirmRow(cancel.dataset.confirmCancel);
          if (row) row.hidden = true;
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
