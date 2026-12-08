import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm } from '../../../lib/ui.js';
import { takeReturn } from '../../../lib/router.js';

/**
 * Вход. На широком экране страница повторяет макет 1309 x 737: фон макета (монета, город, волна) и элементы
 * в тех же координатах, всё масштабируется под окно без прокрутки (переменная --u в CSS, блок .ls).
 * На узком экране те же блоки идут друг за другом.
 */
export default async function page({ navigate, refreshSession, session }) {
  if (session.user) return { redirect: session.user.roleCode === 'client' ? '/cabinet' : '/workplace' };
  return {
    title: 'Вход',
    body: (await view(import.meta.url, 'login.html')).render(),
    mount(root) {
      // сообщение с прошлой страницы (например, «заявка принята») встаёт в карточку на место подзаголовка
      const notice = root.querySelector(':scope > .alert[data-flash]');
      if (notice) {
        root.querySelector('.ls__msg').prepend(notice);
        root.querySelector('#login-form').addEventListener('submit', () => notice.remove(), { once: true });
      }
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
        return navigate(result.home, { replace: true });
      });
    }
  };
}
