import { oneOf } from '../../shared/validate.js';
import { formatDate } from '../../shared/dates.js';
import { XLSX_TYPE } from '../../shared/xlsx.js';
import { sendDownload } from '../../shared/respond.js';
import { isCurrency } from '../../shared/currencies.js';
import * as backupService from './backup.service.js';
import * as reportService from './report.service.js';
import * as reportView from './report.view.js';
import * as interbankService from '../transfers/interbank.service.js';
import * as adminService from './admin.service.js';
import * as eodService from './eod.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import * as settingsService from '../settings/settings.service.js';
import * as ratesService from '../rates/rates.service.js';

/** Параметры ведомости из адреса - период и валюта (неизвестная валюта заменяется на BYN). */
const trialQuery = (req) => ({
  from: req.query.from,
  to: req.query.to,
  currency: isCurrency(req.query.currency) ? req.query.currency : 'BYN'
});

/** Операционный день - текущая банковская дата и контроль двойной записи по валютам. */
export async function eod(req, res) {
  res.json({ bankDate: await eodService.currentBankDate(), balance: await ledgerService.trialBalance() });
}

/**
 * Закрывает один или несколько дней подряд - несколько дней нужны для показа начислений.
 * Возвращает итог последнего дня и обновлённые данные страницы.
 */
export async function runEod(req, res) {
  const { days, ...result } = await eodService.advanceDays(req.user.id, req.body.days);
  res.json({
    ...result,
    days,
    bankDate: result.date,
    balance: await ledgerService.trialBalance(),
    message: `Операционный день закрыт, новая банковская дата: ${formatDate(result.date)}`
  });
}

/** Курсы и тарифы - спреды по валютам и настройки лимитов, комиссий и порогов по группам. */
export async function rates(req, res) {
  res.json({ spreads: await ratesService.spreads(), groups: await settingsService.list() });
}

/** Сохранение спредов. Поля тела запроса называются «USD_buy», «USD_sell» и т. д. */
export async function saveSpreads(req, res) {
  const values = {};
  for (const key of Object.keys(req.body)) {
    const m = /^(\w{3})_(buy|sell)$/.exec(key);
    if (m) (values[m[1]] ??= {})[m[2]] = req.body[key];
  }
  await ratesService.updateSpreads(req.user.id, values);
  res.json({ status: 'ok', message: 'Спред сохранён', spreads: await ratesService.spreads() });
}

/** Обновление курсов с сайта Нацбанка. Если сайт недоступен, остаются запасные курсы. */
export async function refreshRates(req, res) {
  const source = await ratesService.refreshFromNbrb(req.user.id);
  res.json({
    status: 'ok',
    source,
    level: source === 'nbrb' ? 'success' : 'info',
    message: source === 'nbrb' ? 'Курсы обновлены с сайта Нацбанка' : 'Нацбанк недоступен, оставлены запасные курсы',
    spreads: await ratesService.spreads()
  });
}

/** Сохранение лимитов, комиссий и порогов. Ключи тела запроса совпадают с ключами настроек. */
export async function saveSettings(req, res) {
  const changed = await settingsService.update(req.user.id, req.body);
  res.json({
    status: 'ok',
    changed,
    message: changed ? `Сохранено изменений: ${changed}` : 'Изменений нет',
    groups: await settingsService.list()
  });
}

/** Список пользователей с поиском по фамилии или логину и фильтром по роли. */
export async function users(req, res) {
  const q = String(req.query.q ?? '');
  const role = String(req.query.role ?? '');
  res.json({ users: await adminService.listUsers({ q, role }), roles: await adminService.listRoles(), q, role });
}

/** Блокировка и разблокировка - в теле action равно «block» или «unblock». */
export async function blockUser(req, res) {
  const unblock = oneOf(req.body.action, ['block', 'unblock'], 'action', 'Неизвестное действие') === 'unblock';
  await adminService.setBlocked(req.user.id, Number(req.params.id), !unblock);
  res.json({
    status: 'ok',
    blocked: !unblock,
    message: unblock ? 'Пользователь разблокирован' : 'Пользователь заблокирован'
  });
}

/** Создание сотрудника - логин, пароль и роль. */
export async function createUser(req, res) {
  const id = await adminService.createStaff(req.user.id, req.body);
  res.status(201).json({ status: 'ok', id, message: 'Сотрудник добавлен' });
}

/** Смена роли сотрудника. */
export async function changeRole(req, res) {
  await adminService.changeRole(req.user.id, Number(req.params.id), req.body.roleCode);
  res.json({ status: 'ok', message: 'Роль изменена' });
}

/** Журнал аудита с фильтрами по пользователю, событию, результату и периоду (1, 3 или 7 суток). */
export async function audit(req, res) {
  const filters = {
    login: String(req.query.login ?? ''),
    action: String(req.query.action ?? ''),
    result: String(req.query.result ?? ''),
    days: [1, 3, 7].includes(Number(req.query.days)) ? Number(req.query.days) : 0
  };
  res.json({ ...(await adminService.auditLog(filters, req.query.page)), filters });
}

/** Список резервных копий. */
export async function backups(req, res) {
  res.json({ backups: await backupService.listBackups() });
}

/** Резервная копия по кнопке. */
export async function createBackup(req, res) {
  const backup = await backupService.createBackup(req.user.id);
  res.status(201).json({ status: 'ok', backup, message: `Копия создана: ${backup.name}` });
}

/** Восстановление требует слово ВОССТАНОВИТЬ в поле confirm. */
export async function restoreBackup(req, res) {
  await backupService.restoreBackup(req.user.id, req.body.name, req.body.confirm);
  res.json({ status: 'ok', message: 'База данных восстановлена из копии. Все сеансы завершены, войдите заново' });
}

/** Отчёты - оборотно-сальдовая ведомость за период (ошибка периода даёт 422 с полем from) и показатели портфеля. */
export async function reports(req, res) {
  const query = trialQuery(req);
  const trial = await reportService.trialBalance(query);
  res.json({ trial, portfolio: await reportService.portfolio(), currency: query.currency });
}

/** Ведомость в CSV. */
export async function trialCsv(req, res) {
  const report = await reportService.trialBalance(trialQuery(req));
  sendDownload(res, 'text/csv; charset=utf-8', `osv-${report.to}.csv`, reportView.trialCsv(report));
}

/** Ведомость в Excel. */
export async function trialXlsx(req, res) {
  const report = await reportService.trialBalance(trialQuery(req));
  sendDownload(res, XLSX_TYPE, `osv-${report.currency}-${report.to}.xlsx`, reportView.trialXlsx(report));
}

/** Клиринг - очередь на отправку, пакеты и банки-контрагенты. */
export async function clearing(req, res) {
  res.json(await interbankService.clearingOverview());
}
