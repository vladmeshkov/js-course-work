// Постраничный вывод списков - номер страницы из запроса, смещение и сведения для переключателя.

// Загружает страницу списка. fetch({ limit, offset }) возвращает { rows, total }.
// Номер страницы за последней приводится к последней, чтобы после смены фильтров не получить пустую страницу.
// page - номер страницы из запроса (строка или число)
// size - записей на странице
// -> { rows, total, page, pages, pageSize }
export async function paged(page, size, fetch) {
  let current = Math.max(1, Math.trunc(Number(page)) || 1);
  let found = await fetch({ limit: size, offset: (current - 1) * size });
  const pages = Math.max(1, Math.ceil(found.total / size));
  if (current > pages) {
    current = pages;
    found = await fetch({ limit: size, offset: (current - 1) * size });
  }
  return { rows: found.rows, total: found.total, page: current, pages, pageSize: size };
}
