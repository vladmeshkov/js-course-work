import { api, query, ApiError } from '../../../lib/api.js';
import { showAlert } from '../../../lib/ui.js';
import { view } from '../../../lib/view.js';
import { stamp, replaceUrl } from '../admin-ui.js';
import { actionLabel, actionChoices, entityLabel } from '../../../lib/labels.js';

const PERIODS = [
  [1, 'Сутки'],
  [3, 'Три дня'],
  [7, 'Неделя']
];

/** Объект записи: длинный идентификатор (UUID) сокращается до последних символов, полный виден в подсказке. */
const objectLabel = (r) => {
  if (!r.entity) return '';
  const id = String(r.entity_id ?? '');
  return `${entityLabel(r.entity)} ${id.length > 12 ? '…' + id.slice(-6) : `№ ${id}`}`;
};

/** Строки журнала для шаблона table: строка раскрывается и показывает адрес и подробности. */
const tableData = (rows) => ({
  rows: rows.map((r) => ({
    id: r.id,
    rowId: `a${r.id}`,
    at: stamp(r.at, 19),
    login: r.login || '–',
    action: r.action,
    actionName: actionLabel(r.action),
    objectTitle: r.entity ? r.entity + ' ' + (r.entity_id ?? '') : '',
    object: objectLabel(r),
    ok: r.result === 'success',
    ip: r.ip || '–',
    details: JSON.stringify(r.details)
  }))
});

export default async function page({ query: params }) {
  const [{ rows, filters }, v] = await Promise.all([
    api.get('/admin/audit', params),
    view(import.meta.url, 'admin-audit.html')
  ]);
  return {
    title: 'Журнал аудита',
    body: v.render({
      countText: `Показано записей: ${rows.length}`,
      filters,
      actions: actionChoices().map(([code, name]) => ({ value: code, label: name, selected: filters.action === code })),
      periods: PERIODS.map(([d, name]) => ({ value: d, label: name, selected: filters.days === d })),
      success: filters.result === 'success',
      failure: filters.result === 'failure',
      table: v.part('table', tableData(rows))
    }),
    mount(root) {
      const form = root.querySelector('#audit-filter');
      const target = root.querySelector('#audit-table');
      const toggle = (row) => {
        const detail = root.querySelector(`#${row.dataset.auditToggle}`);
        if (!detail) return;
        detail.hidden = !detail.hidden;
        row.setAttribute('aria-expanded', String(!detail.hidden));
      };
      target.addEventListener('click', (event) => {
        const row = event.target.closest('[data-audit-toggle]');
        if (row) toggle(row);
      });
      target.addEventListener('keydown', (event) => {
        const row = event.target.closest?.('[data-audit-toggle]');
        if (row && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          toggle(row);
        }
      });
      // фильтры применяются без перезагрузки страницы: обновляются список и адрес
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        button.classList.add('is-loading');
        try {
          const filter = Object.fromEntries(
            [...new FormData(form)].map(([name, value]) => [name, String(value).trim()])
          );
          const result = await api.get('/admin/audit', filter);
          target.replaceChildren(v.part('table', tableData(result.rows)));
          root.querySelector('#audit-count').textContent = `Показано записей: ${result.rows.length}`;
          replaceUrl('/admin/audit', query(filter));
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          showAlert(root, 'error', error.message);
        } finally {
          button.classList.remove('is-loading');
        }
      });
    }
  };
}
