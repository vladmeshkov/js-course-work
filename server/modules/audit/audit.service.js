import * as auditModel from './audit.model.js';

/**
 * Записывает событие в журнал аудита. Можно передать клиент транзакции, чтобы запись
 * попала в ту же транзакцию, что и операция.
 * @param {{userId?:number, action:string, entity?:string, entityId?:string|number, result?:'success'|'failure', ip?:string, details?:object}} event
 * @param {import('../../db/pool.js').Db} [db]
 */
export function log(event, db) {
  return auditModel.insert(db, event);
}

export function latest(limit) {
  return auditModel.latest(limit);
}

export function recentForUser(userId, actions, limit) {
  return auditModel.recentForUser(userId, actions, limit);
}

/** Записей журнала на одной странице. */
export const PAGE_SIZE = 50;

/**
 * Журнал с фильтрами по страницам (рабочее место администратора). Номер страницы за последней
 * приводится к последней, чтобы после смены фильтров не получить пустую страницу.
 * @returns {Promise<{rows:object[], total:number, page:number, pages:number, pageSize:number}>}
 */
export async function search(filters, page = 1) {
  let current = Math.max(1, Math.trunc(Number(page)) || 1);
  let found = await auditModel.search(filters, { limit: PAGE_SIZE, offset: (current - 1) * PAGE_SIZE });
  const pages = Math.max(1, Math.ceil(found.total / PAGE_SIZE));
  if (current > pages) {
    current = pages;
    found = await auditModel.search(filters, { limit: PAGE_SIZE, offset: (current - 1) * PAGE_SIZE });
  }
  return { rows: found.rows, total: found.total, page: current, pages, pageSize: PAGE_SIZE };
}
