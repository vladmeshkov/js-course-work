import { view } from '../../../lib/view.js';
import { api } from '../../../lib/api.js';
import { bindForm, flash } from '../../../lib/ui.js';
import { keepCodes } from '../recovery-codes.js';

/**
 * Настройка двухфакторной защиты - QR-код и подтверждение кодом.
 * Сюда же попадает сотрудник, которому защита обязательна.
 */
export default async function page({ navigate, refreshSession, session }) {
  if (session.user.totpEnabled) return { redirect: '/security' };
  const [setup, v] = await Promise.all([api.get('/security/2fa/setup'), view(import.meta.url, 'security-setup.html')]);
  return {
    title: 'Включить двухфакторную защиту',
    // Секрет показываем группами по 4 символа - так его легче ввести вручную, если QR не считывается.
    body: v.render({ qr: setup.qrSvg, secret: setup.secret.replace(/(.{4})/g, '$1 ').trim() }),
    mount(root) {
      bindForm(root.querySelector('#setup-form'), async (data) => {
        const result = await api.post('/security/2fa/setup', data);
        keepCodes(result.recoveryCodes);
        await refreshSession();
        flash('success', result.message);
        await navigate('/security', { replace: true });
      });
    }
  };
}
