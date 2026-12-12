import * as auditModel from './audit.model.js';
import { paged } from '../../shared/paging.js';

// Записывает событие в журнал аудита. Можно передать клиент транзакции, чтобы запись
// попала в ту же транзакцию, что и операция.
// event - { userId, action, entity, entityId, result, ip, details }
export function log(event, db) {
  return auditModel.insert(db, event);
}

export function recentForUser(userId, actions, limit) {
  return auditModel.recentForUser(userId, actions, limit);
}

// Записей журнала на одной странице.
export const PAGE_SIZE = 50;

// Журнал с фильтрами по страницам (рабочее место администратора).
export function search(filters, page = 1) {
  return paged(page, PAGE_SIZE, (slice) => auditModel.search(filters, slice));
}
