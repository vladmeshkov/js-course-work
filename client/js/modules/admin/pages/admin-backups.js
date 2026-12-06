import { html } from '../../../lib/html.js';
import { api } from '../../../lib/api.js';
import { bindForm, errorSlot, flash, emptyState } from '../../../lib/ui.js';
import { stamp } from '../admin-ui.js';
import { asideCard } from '../../../lib/aside.js';

export default async function page({ navigate, refreshSession }) {
  const { backups } = await api.get('/admin/backups');
  return {
    title: 'Резервные копии',
    body: html`<div class="between"><h1 class="h-ico"><img src="/img/3d/database.webp" alt="" width="64" height="64">Резервные копии</h1>
  <form id="create-form"><button class="btn" type="submit">Создать копию</button></form></div>
<div class="with-aside">
<section class="tile">
  <p class="muted m0 mb10">Копия делается утилитой mysqldump и шифруется ключом DATA_KEY. Автоматически создаётся по расписанию из настроек сервера.</p>
  ${backups.length ? '' : emptyState('database', 'Копий пока нет. Создайте первую кнопкой «Создать копию».')}
  ${backups.map(
    (b) => html`<div class="account">
      <div><div class="account__title">${b.name}</div><div class="account__iban">${stamp(b.createdAt)}, ${Math.max(1, Math.round(b.size / 1024))} КБ</div></div>
      <form class="actions" data-restore="${b.name}" novalidate>
        <input class="mini mini--wide" name="confirm" placeholder="Слово ВОССТАНОВИТЬ" aria-label="Подтверждение восстановления" autocomplete="off">
        <button class="btn btn--ghost btn--small text-bad" type="submit">Восстановить</button>${errorSlot('confirm')}</form>
    </div>`
  )}
  <div class="alert alert--info mt10">Восстановление заменяет все текущие данные данными из копии. Действие необратимо, перед ним создайте свежую копию. Журнал аудита сохраняется, все пользователи должны будут войти заново.</div>
</section>
${asideCard({
  heading: 'Как устроены копии',
  tips: [
    ['safe', 'Шифрование', 'Файл копии шифруется AES-256-GCM, без ключа сервера его не прочитать.'],
    ['receipt', 'Расписание', 'Сервер делает копию автоматически, по умолчанию раз в сутки.'],
    ['coins', 'Хранение', 'Старые копии удаляются, остаются последние 14.'],
    ['lock', 'Восстановление', 'Только с подтверждением словом ВОССТАНОВИТЬ, действие пишется в журнал.']
  ]
})}
</div>`,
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
