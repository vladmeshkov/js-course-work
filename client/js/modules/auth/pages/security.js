import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash, showAlert } from '../../../lib/ui.js';
import { takeCodes } from '../recovery-codes.js';
import { isStaff } from '../../../lib/session.js';

export default async function page({ session, navigate, refreshSession }) {
  const [{ locked, left, mail }, v] = await Promise.all([api.get('/security'), view(import.meta.url, 'security.html')]);
  const user = session.user;
  return {
    title: 'Безопасность',
    body: v.render({
      codes: takeCodes(),
      totp: user.totpEnabled,
      totpText: user.totpEnabled ? 'Включена' : 'Выключена',
      leftText: `Неиспользованных резервных кодов: ${left}`,
      locked,
      client: !isStaff(session),
      mail,
      noEmail: Boolean(mail?.enabled && !mail.email),
      mailOn: Boolean(mail?.enabled && mail.email),
      notifyEmail: user.notifyEmail
    }),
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
