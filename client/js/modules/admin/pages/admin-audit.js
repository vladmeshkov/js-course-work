import { api, query, ApiError } from '../../../lib/api.js';
import { showAlert } from '../../../lib/ui.js';
import { view } from '../../../lib/view.js';
import { loadPager } from '../../../lib/pager.js';
import { dateTime } from '../../../lib/format.js';
import { replaceUrl } from '../admin-ui.js';
import { actionLabel, actionChoices, entityLabel } from '../../../lib/labels.js';

const PERIODS = [
  [1, 'Сутки'],
  [3, 'Три дня'],
  [7, 'Неделя']
];

/** Объект записи - длинный идентификатор (UUID) сокращается до последних символов, полный виден в подсказке. */
const objectLabel = (r) => {
  if (!r.entity) return '';
  const id = String(r.entity_id ?? '');
  return `${entityLabel(r.entity)} ${id.length > 12 ? '…' + id.slice(-6) : `№ ${id}`}`;
};

/** Строки журнала для шаблона table - строка раскрывается и показывает адрес и подробности. */
const tableData = (pager, { rows, ...paging }) => ({
  pager: pager(paging, { label: 'Страницы журнала' }),
  rows: rows.map((r) => ({
    id: r.id,
    rowId: `a${r.id}`,
    at: dateTime(r.at, { seconds: true }),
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

/** Журнал аудита - фильтры, раскрываемые строки и страницы по 50 записей без перезагрузки. */
export default async function page({ query: params }) {
  const [log, v, pager] = await Promise.all([
    api.get('/admin/audit', params),
    view(import.meta.url, 'admin-audit.html'),
    loadPager()
  ]);
  return {
    title: 'Журнал аудита',
    body: v.render({
      countText: `Найдено записей: ${log.total.toLocaleString('ru-RU')}`,
      filters: log.filters,
      actions: actionChoices().map(([code, name]) => ({
        value: code,
        label: name,
        selected: log.filters.action === code
      })),
      periods: PERIODS.map(([d, name]) => ({ value: d, label: name, selected: log.filters.days === d })),
      success: log.filters.result === 'success',
      failure: log.filters.result === 'failure',
      table: v.part('table', tableData(pager, log))
    }),
    mount(root) {
      const form = root.querySelector('#audit-filter');
      const target = root.querySelector('#audit-table');
      // Если в адресе страница за последней, сервер отдал последнюю. Исправляем номер и в адресе.
      if (params.page && Number(params.page) !== log.page) {
        replaceUrl('/admin/audit', query({ ...params, page: log.page > 1 ? log.page : '' }));
      }
      // строка журнала раскрывается и показывает подробности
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
      // Фильтры и страницы применяются без перезагрузки - обновляются таблица, счётчик и адрес.
      const load = async (page, button) => {
        button.classList.add('is-loading');
        try {
          const filter = Object.fromEntries(
            [...new FormData(form)].map(([name, value]) => [name, String(value).trim()])
          );
          if (page > 1) filter.page = String(page);
          const result = await api.get('/admin/audit', filter);
          target.replaceChildren(v.part('table', tableData(pager, result)));
          root.querySelector('#audit-count').textContent = `Найдено записей: ${result.total.toLocaleString('ru-RU')}`;
          if (result.page > 1) filter.page = String(result.page);
          else delete filter.page;
          replaceUrl('/admin/audit', query(filter));
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          showAlert(root, 'error', error.message);
        } finally {
          button.classList.remove('is-loading');
        }
      };
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        load(1, form.querySelector('button[type="submit"]'));
      });
      target.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-page]');
        if (!button || button.disabled) return;
        await load(Number(button.dataset.page), button);
        target.scrollIntoView({ block: 'start' });
      });
    }
  };
}
