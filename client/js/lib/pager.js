// Постраничный переключатель для длинных списков (журнал аудита, выписка, квитанции). Разметка в pager.html.
// Кнопки несут data-page с номером страницы - страница ловит нажатие делегированием и загружает нужную часть.
import { view } from './view.js';

/** Номера страниц - первая, последняя и соседние с текущей, пропуски заменяет многоточие. */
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

/**
 * Загружает разметку и возвращает функцию, которая собирает переключатель по сведениям о странице.
 * Если страница всего одна, функция вернёт пустую строку.
 * @returns {Promise<(p: {page:number, pages:number, pageSize:number, total:number}, opts?: {label?:string, noun?:string}) => Node|string>}
 */
export async function loadPager() {
  const v = await view(import.meta.url, 'pager.html');
  return ({ page, pages, pageSize, total }, { label = 'Страницы списка', noun = 'Записи' } = {}) => {
    if (pages <= 1) return '';
    const from = (page - 1) * pageSize + 1;
    return v.part('pager', {
      label,
      range: `${noun} ${from}-${Math.min(page * pageSize, total)} из ${total.toLocaleString('ru-RU')}`,
      prev: page - 1,
      next: page + 1,
      first: page === 1,
      last: page === pages,
      items: pageItems(page, pages)
    });
  };
}

/** Срез массива для страницы page (выписка уже загружена целиком). */
export function slicePage(list, page, pageSize) {
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const current = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), pages);
  return {
    rows: list.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pages,
    pageSize,
    total: list.length
  };
}
