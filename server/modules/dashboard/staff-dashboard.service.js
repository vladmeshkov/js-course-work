import * as liquidityService from '../ledger/liquidity.service.js';
import { formatAmount } from '../../shared/money.js';
import { formatDate } from '../../shared/dates.js';
import { pool } from '../../db/pool.js';
import * as staffModel from './staff-dashboard.model.js';
import { currentBankDate } from '../../shared/bank-date.js';
import { listBackups } from '../admin/backup.service.js';
import * as interbankService from '../transfers/interbank.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { navFor } from '../auth/navigation.js';

/** Значок и подпись раздела на рабочем месте. */
const SECTIONS = {
  '/staff/kyc': ['check', 'Проверка анкет новых клиентов'],
  '/staff/cash': ['cash', 'Взнос и выдача наличных'],
  '/staff/incoming': ['envelope', 'Платежи из других банков'],
  '/staff/accounts': ['lock', 'Блокировка счетов по основанию'],
  '/staff/loans': ['percent', 'Решения по заявкам на кредит'],
  '/staff/fraud': ['shield', 'Задержанные переводы'],
  '/admin/reports': ['chart-doc', 'ОСВ и показатели портфеля'],
  '/admin/rates': ['coins', 'Спреды, лимиты и комиссии'],
  '/admin/users': ['key', 'Роли и блокировка входа'],
  '/admin/audit': ['journal', 'Кто, что и когда сделал'],
  '/admin/backups': ['database', 'Копии базы данных'],
  '/admin/clearing': ['two-banks', 'Пакеты платежей в другие банки'],
  '/admin/eod': ['calendar', 'Закрытие операционного дня']
};

/** Плитка-показатель. hot - подсветить, если в очереди кто-то ждёт. */
const metric = (label, value, href, icon, hot = false) => ({ label, value, href, icon, hot });

/**
 * Блоки очередей (анкеты, кредиты, антифрод) - показатели и несколько ближайших задач.
 * forUser вызывает их только по правам роли.
 */
async function kycBlock() {
  const n = await staffModel.count('kycSubmitted');
  const rows = await staffModel.submittedKyc();
  return {
    metrics: [metric('Анкеты на проверке', n, '/staff/kyc', 'check', n > 0)],
    queue: {
      title: 'Анкеты на проверке',
      href: '/staff/kyc',
      empty: 'Новых анкет нет.',
      items: rows.map((r) => ({
        title: `${r.last_name} ${r.first_name}`,
        meta: `подана ${formatDate(new Date(r.created_at))}`,
        href: `/staff/kyc/${r.id}`
      }))
    }
  };
}

/** Блок кредитного специалиста на рабочем месте. */
async function loansBlock() {
  const n = await staffModel.count('loansToReview');
  const rows = await staffModel.loansToReview();
  return {
    metrics: [
      metric('Заявки на кредит', n, '/staff/loans', 'percent', n > 0),
      metric('Кредитов с просрочкой', await staffModel.count('overdueLoans'), '/admin/reports', 'hourglass')
    ],
    queue: {
      title: 'Заявки на кредит',
      href: '/staff/loans',
      empty: 'Заявок на рассмотрении нет.',
      items: rows.map((r) => ({
        title: `${r.last_name} ${r.first_name}`,
        meta: `балл ${r.score}, сумма ${formatAmount(r.amount)} BYN`,
        href: `/staff/loans/${r.id}`
      }))
    }
  };
}

/** Блок антифрода на рабочем месте. */
async function fraudBlock() {
  const n = await staffModel.count('openFraudCases');
  const rows = await staffModel.openFraudCases();
  return {
    metrics: [metric('Задержанные переводы', n, '/staff/fraud', 'shield', n > 0)],
    queue: {
      title: 'Задержанные переводы',
      href: '/staff/fraud',
      empty: 'Очередь пуста.',
      items: rows.map((r) => ({
        title: r.login,
        meta: `риск ${r.score} баллов, ${formatAmount(r.amount_byn)} BYN`,
        href: `/staff/fraud/${r.id}`
      }))
    }
  };
}

/** Показатели администратора - пользователи и неудачные входы. */
async function adminMetrics(can) {
  const list = [];
  if (can('users.manage')) {
    list.push(metric('Пользователей', await staffModel.count('users'), '/admin/users', 'key'));
    list.push(metric('Заблокировано', await staffModel.count('blockedUsers'), '/admin/users', 'lock'));
  }
  if (can('audit.view')) {
    list.push(
      metric('Неудачных входов за сутки', await staffModel.count('failedLoginsDay'), '/admin/audit', 'journal')
    );
  }
  return list;
}

/** «Состояние системы» - сверка проводок по валютам, клиринг, деньги банка, резервные копии, последние события. */
async function systemState(can) {
  const eod = can('eod.run');
  const trial = eod ? await ledgerService.trialBalance(pool) : [];
  const backups = can('backup.manage') ? await listBackups() : [];
  return {
    balanced: trial.every((t) => t.ok),
    currencies: trial.map((t) => ({ currency: t.currency, ok: t.ok })),
    clearingQueue: eod ? (await interbankService.clearingOverview()).queue.length : 0,
    showTrial: eod,
    liquidity: eod ? await liquidityService.overview(pool) : null,
    lastBackup: backups[0] ? new Date(backups[0].createdAt).toISOString().slice(0, 16).replace('T', ' ') : null,
    showBackup: can('backup.manage'),
    events: can('audit.view') ? await staffModel.recentAuditEvents() : []
  };
}

/**
 * Главная сотрудника - показатели и ближайшие задачи только по тем разделам, на которые у роли есть права.
 * @param {{permissions:string[]}} user
 */
export async function forUser(user) {
  // блоки собираются только по тем правам, что есть у сотрудника
  const can = (p) => user.permissions.includes(p);
  const metrics = [];
  const queues = [];
  const add = ({ metrics: m, queue }) => {
    metrics.push(...m);
    queues.push(queue);
  };

  if (can('kyc.review')) add(await kycBlock());
  if (can('cash.operate')) {
    metrics.push(metric('Кассовых операций сегодня', await staffModel.count('cashToday'), '/staff/cash', 'cash'));
  }
  if (can('account.freeze')) {
    metrics.push(metric('Заблокированных счетов', await staffModel.count('frozenAccounts'), '/staff/accounts', 'lock'));
  }
  if (can('loan.review')) add(await loansBlock());
  if (can('fraud.review')) add(await fraudBlock());

  let admin = null;
  if (['users.manage', 'audit.view', 'eod.run', 'backup.manage'].some(can)) {
    admin = await systemState(can);
    metrics.push(...(await adminMetrics(can)));
  }
  // Разделы роли берём из того же списка, что и верхнее меню (без самого рабочего места).
  const sections = navFor(user)
    .filter((i) => SECTIONS[i.href])
    .map((i) => ({ ...i, icon: SECTIONS[i.href][0], hint: SECTIONS[i.href][1] }));
  return { bankDate: await currentBankDate(), metrics, queues, admin, sections };
}
