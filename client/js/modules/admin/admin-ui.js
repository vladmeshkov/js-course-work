// Помощники страниц администрирования.

/** Меняет адрес в строке браузера без перехода - фильтры списка сохранятся при обновлении страницы и в ссылке. */
export function replaceUrl(path, queryString) {
  history.replaceState(null, '', path + queryString);
}
