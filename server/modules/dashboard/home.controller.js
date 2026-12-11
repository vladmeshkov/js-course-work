import { NotFoundError } from '../../shared/errors.js';
import * as searchService from './search.service.js';
import * as dashboardService from './dashboard.service.js';
import { findInfoPage } from './info.content.js';

/** Данные главной страницы гостя - лучшие ставки и курсы. */
export async function home(req, res) {
  res.json(await dashboardService.forGuest());
}

/** Статические страницы - политика, условия, тарифы, лицензия, восстановление пароля. */
export function info(req, res) {
  const page = findInfoPage(req.params.slug);
  if (!page) throw new NotFoundError('Страница не найдена');
  res.json(page);
}

/** JSON-индекс для поиска в шапке. */
export async function searchIndex(req, res) {
  res.json(await searchService.buildIndex(req.user));
}
