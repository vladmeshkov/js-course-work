import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { takeReturn } from '../../../lib/router.js';

/** Второй шаг входа - код из приложения-аутентификатора или резервный код. */
export default async function page({ navigate, refreshSession }) {
  const { pending } = await api.get('/login/2fa');
  if (!pending) return { redirect: '/login' };
  return {
    title: 'Код подтверждения',
    body: (await view(import.meta.url, 'login-2fa.html')).render(),
    mount(root) {
      bindForm(root.querySelector('#code-form'), async (data) => {
        let result;
        try {
          result = await api.post('/login/2fa', data);
        } catch (error) {
          if (error.code === 'login_expired') {
            // Попытка входа сгорела (много неверных кодов или истекло время) - начинаем вход заново.
            flash('error', error.message);
            return navigate('/login', { replace: true });
          }
          throw error;
        }
        await refreshSession();
        const back = takeReturn();
        if (back) return navigate(back, { replace: true });
        return navigate(result.home, { replace: true });
      });
    }
  };
}
