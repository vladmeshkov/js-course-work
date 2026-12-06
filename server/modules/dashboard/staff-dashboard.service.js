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

/**
 * Главная сотрудника: показатели и ближайшие задачи только по тем разделам, на которые у роли есть права.
 * @param {{permissions:string[]}} user
 */
export async function forUser(user) {
  const can = (p) => user.permissions.includes(p);
  const metrics = [];
  const queues = [];

  if (can('kyc.review')) {
    const rows = await staffModel.submittedKyc();
    const n = await staffModel.count('kycSubmitted');
    metrics.push({ label: 'Анкеты на проверке', value: n, href: '/staff/kyc', icon: 'check', hot: n > 0 });
    queues.push({
      title: 'Анкеты на проверке',
      href: '/staff/kyc',
      empty: 'Новых анкет нет.',
      items: rows.map((r) => ({
        title: `${r.last_name} ${r.first_name}`,
        meta: `подана ${formatDate(new Date(r.created_at))}`,
        href: `/staff/kyc/${r.id}`
      }))
    });
  }
  if (can('cash.operate')) {
    metrics.push({
      label: 'Кассовых операций сегодня',
      value: await staffModel.count('cashToday'),
      href: '/staff/cash',
      icon: 'cash'
    });
  }
  if (can('account.freeze')) {
    metrics.push({
      label: 'Заблокированных счетов',
      value: await staffModel.count('frozenAccounts'),
      href: '/staff/accounts',
      icon: 'lock'
    });
  }
  if (can('loan.review')) {
    const rows = await staffModel.loansToReview();
    const n = await staffModel.count('loansToReview');
    metrics.push({ label: 'Заявки на кредит', value: n, href: '/staff/loans', icon: 'percent', hot: n > 0 });
    metrics.push({
      label: 'Кредитов с просрочкой',
      value: await staffModel.count('overdueLoans'),
      href: '/admin/reports',
      icon: 'hourglass'
    });
    queues.push({
      title: 'Заявки на кредит',
      href: '/staff/loans',
      empty: 'Заявок на рассмотрении нет.',
      items: rows.map((r) => ({
        title: `${r.last_name} ${r.first_name}`,
        meta: `балл ${r.score}, сумма ${formatAmount(r.amount)} BYN`,
        href: `/staff/loans/${r.id}`
      }))
    });
  }
  if (can('fraud.review')) {
    const rows = await staffModel.openFraudCases();
    const n = await staffModel.count('openFraudCases');
    metrics.push({ label: 'Задержанные переводы', value: n, href: '/staff/fraud', icon: 'shield', hot: n > 0 });
    queues.push({
      title: 'Задержанные переводы',
      href: '/staff/fraud',
      empty: 'Очередь пуста.',
      items: rows.map((r) => ({
        title: r.login,
        meta: `риск ${r.score} баллов, ${formatAmount(r.amount_byn)} BYN`,
        href: `/staff/fraud/${r.id}`
      }))
    });
  }

  let admin = null;
  if (can('users.manage') || can('audit.view') || can('eod.run') || can('backup.manage')) {
    const trial = can('eod.run') ? await ledgerService.trialBalance(pool) : [];
    const backups = can('backup.manage') ? await listBackups() : [];
    const events = can('audit.view') ? await staffModel.recentAuditEvents() : [];
    if (can('users.manage')) {
      metrics.push({
        label: 'Пользователей',
        value: await staffModel.count('users'),
        href: '/admin/users',
        icon: 'key'
      });
      metrics.push({
        label: 'Заблокировано',
        value: await staffModel.count('blockedUsers'),
        href: '/admin/users',
        icon: 'lock'
      });
    }
    if (can('audit.view')) {
      metrics.push({
        label: 'Неудачных входов за сутки',
        value: await staffModel.count('failedLoginsDay'),
        href: '/admin/audit',
        icon: 'journal'
      });
    }
    admin = {
      balanced: trial.every((t) => t.ok),
      currencies: trial.map((t) => ({ currency: t.currency, ok: t.ok })),
      clearingQueue: can('eod.run') ? (await interbankService.clearingOverview()).queue.length : 0,
      showTrial: can('eod.run'),
      liquidity: can('eod.run') ? await liquidityService.overview(pool) : null,
      lastBackup: backups[0] ? new Date(backups[0].createdAt).toISOString().slice(0, 16).replace('T', ' ') : null,
      showBackup: can('backup.manage'),
      events
    };
  }
  // разделы роли из того же списка, что и верхнее меню, без самого рабочего места
  const sections = navFor(user)
    .filter((i) => SECTIONS[i.href])
    .map((i) => ({ ...i, icon: SECTIONS[i.href][0], hint: SECTIONS[i.href][1] }));
  return { bankDate: await currentBankDate(), metrics, queues, admin, sections };
}
