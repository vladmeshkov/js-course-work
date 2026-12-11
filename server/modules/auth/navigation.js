import { isClient } from '../../shared/roles.js';

/** Пункты верхнего меню в зависимости от роли. */

const GUEST = [
  { label: 'Вклады', href: '/deposits' },
  { label: 'Кредиты', href: '/loans' },
  { label: 'Курсы валют', href: '/rates' },
  { label: 'Новости', href: '/news' }
];

const CLIENT = [
  { label: 'Главная', href: '/cabinet' },
  { label: 'Счета и карты', href: '/accounts' },
  { label: 'Платежи и переводы', href: '/payments' },
  { label: 'Вклады', href: '/deposits' },
  { label: 'Кредиты', href: '/loans' }
];

// разделы сотрудника - пункт виден, если у роли есть право
const STAFF_SECTIONS = [
  { permission: 'kyc.review', label: 'Анкеты', href: '/staff/kyc' },
  { permission: 'cash.operate', label: 'Касса', href: '/staff/cash' },
  { permission: 'cash.operate', label: 'Входящие', href: '/staff/incoming' },
  { permission: 'account.freeze', label: 'Счета клиентов', href: '/staff/accounts' },
  { permission: 'loan.review', label: 'Заявки на кредит', href: '/staff/loans' },
  { permission: 'fraud.review', label: 'Антифрод', href: '/staff/fraud' },
  { permission: 'reports.view', label: 'Отчёты', href: '/admin/reports' },
  { permission: 'rates.manage', label: 'Курсы и тарифы', href: '/admin/rates' },
  { permission: 'users.manage', label: 'Пользователи', href: '/admin/users' },
  { permission: 'audit.view', label: 'Журнал', href: '/admin/audit' },
  { permission: 'backup.manage', label: 'Резервные копии', href: '/admin/backups' },
  { permission: 'eod.run', label: 'Клиринг', href: '/admin/clearing' },
  { permission: 'eod.run', label: 'Опердень', href: '/admin/eod' }
];

/** Пункты меню по роли. Сотрудник видит только разделы, на которые есть права. */
export function navFor(user) {
  if (!user) return GUEST;
  if (isClient(user)) return CLIENT;
  const sections = STAFF_SECTIONS.filter((s) => user.permissions.includes(s.permission));
  return [{ label: 'Рабочее место', href: '/workplace' }, ...sections.map(({ label, href }) => ({ label, href }))];
}
