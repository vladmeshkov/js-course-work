// Помощники страниц администрирования.

/** Текущий адрес страницы без перезагрузки: используется при обновлении списка по фильтрам. */
export function replaceUrl(path, queryString) {
  history.replaceState(null, '', path + queryString);
}
