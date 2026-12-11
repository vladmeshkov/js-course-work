import { dateTime } from '../../../lib/format.js';
import { api } from '../../../lib/api.js';
import { view } from '../../../lib/view.js';
import { bindForm, flash } from '../../../lib/ui.js';

export default async function page({ navigate, refreshSession }) {
  const [{ backups }, v] = await Promise.all([api.get('/admin/backups'), view(import.meta.url, 'admin-backups.html')]);
  return {
    title: 'Резервные копии',
    body: v.render({
      backups: backups.map((b) => ({
        name: b.name,
        info: `${dateTime(b.createdAt)}, ${Math.max(1, Math.round(b.size / 1024))} КБ`
      }))
    }),
    mount(root) {
      bindForm(root.querySelector('#create-form'), async () => {
        const result = await api.post('/admin/backups');
        flash('success', result.message);
        await navigate('/admin/backups', { replace: true });
      });
      root.querySelectorAll('[data-restore]').forEach((form) =>
        bindForm(form, async (data) => {
          const result = await api.post('/admin/backups/restore', {
            name: form.dataset.restore,
            confirm: data.confirm
          });
          // после восстановления все сеансы завершены: обновляем сессию и переходим ко входу
          await refreshSession();
          flash('success', result.message);
          await navigate('/login', { replace: true });
        })
      );
    }
  };
}
