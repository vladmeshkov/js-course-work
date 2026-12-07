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

/** Журнал с фильтрами (рабочее место администратора). */
export function search(filters, limit) {
  return auditModel.search(filters, limit);
}
