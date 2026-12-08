import * as auditModel from './audit.model.js';
import { paged } from '../../shared/paging.js';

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

/** Журнал с фильтрами по страницам (рабочее место администратора). */
export function search(filters, page = 1) {
  return paged(page, PAGE_SIZE, (slice) => auditModel.search(filters, slice));
}
