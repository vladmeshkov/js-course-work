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

/** Номера страниц для переключателя: первая, последняя и соседние с текущей, пропуски заменяет многоточие. */
function pageItems(page, pages) {
  const shown = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const items = [];
  shown.forEach((n, i) => {
    if (i && n - shown[i - 1] > 1) items.push({ gap: true });
    items.push({ page: n, current: n === page ? 'page' : null, label: `Страница ${n}` });
  });
  return items;
}

/** Переключатель страниц и подпись «Записи 51-100 из N»; при одной странице не показывается. */
function pagerData({ page, pages, pageSize, total }) {
  if (pages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  return {
    range: `Записи ${from}-${Math.min(page * pageSize, total)} из ${total.toLocaleString('ru-RU')}`,
    prev: page - 1,
    next: page + 1,
    first: page === 1,
    last: page === pages,
    items: pageItems(page, pages)
  };
}

/** Строки журнала для шаблона table: строка раскрывается и показывает адрес и подробности. */
const tableData = ({ rows, ...paging }) => ({
  pager: pagerData(paging),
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
  const [log, v] = await Promise.all([api.get('/admin/audit', params), view(import.meta.url, 'admin-audit.html')]);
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
      table: v.part('table', tableData(log))
    }),
    mount(root) {
      const form = root.querySelector('#audit-filter');
      const target = root.querySelector('#audit-table');
      // номер страницы за последней сервер привёл к последней: адрес показывает настоящую страницу
      if (params.page && Number(params.page) !== log.page) {
        replaceUrl('/admin/audit', query({ ...params, page: log.page > 1 ? log.page : '' }));
      }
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
      // фильтры и страницы применяются без перезагрузки: обновляются таблица, счётчик и адрес
      const load = async (page, button) => {
        button.classList.add('is-loading');
        try {
          const filter = Object.fromEntries(
            [...new FormData(form)].map(([name, value]) => [name, String(value).trim()])
          );
          if (page > 1) filter.page = String(page);
          const result = await api.get('/admin/audit', filter);
          target.replaceChildren(v.part('table', tableData(result)));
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
