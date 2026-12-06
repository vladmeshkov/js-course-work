import { navFor } from '../auth/navigation.js';
import { formatAmount } from '../../shared/money.js';
import { formatIban } from '../../shared/iban.js';
import * as clientModel from '../clients/client.model.js';
import * as accountService from '../accounts/account.service.js';
import * as cardService from '../cards/card.service.js';
import * as paymentService from '../payments/payment.service.js';

// значки пунктов поиска - имена линейных значков клиента (client/js/lib/icons.js)
const STAFF_ICONS = {
  '/workplace': 'home',
  '/staff/kyc': 'user',
  '/staff/cash': 'cash',
  '/staff/incoming': 'in',
  '/staff/accounts': 'wallet',
  '/staff/loans': 'percent',
  '/staff/fraud': 'shield',
  '/admin/reports': 'news',
  '/admin/rates': 'swap',
  '/admin/users': 'user',
  '/admin/audit': 'receipt',
  '/admin/backups': 'safe',
  '/admin/clearing': 'transfer',
  '/admin/eod': 'check'
};

/** Значок категории платежей по её названию. */
function payIcon(name) {
  const t = String(name);
  if (/коммун|жку/i.test(t)) return 'home';
  if (/связ|интернет/i.test(t)) return 'phone';
  if (/транспорт/i.test(t)) return 'car';
  if (/благотвор/i.test(t)) return 'heart';
  if (/образован/i.test(t)) return 'news';
  return 'receipt';
}

/**
 * Индекс быстрого поиска из шапки: разделы, действия, каталог платежей, счета и карты клиента.
 * @returns {Promise<{group: string, cat: string, icon: string, currency?: string, title: string, sub: string, hint: string, href: string}[]>}
 */
export async function buildIndex(user) {
  if (!user) {
    return [
      {
        group: 'Разделы',
        cat: 'Действия',
        icon: 'coins',
        title: 'Вклады',
        sub: 'Ставки и калькулятор дохода',
        hint: 'Вклады',
        href: '/deposits'
      },
      {
        group: 'Разделы',
        cat: 'Действия',
        icon: 'percent',
        title: 'Кредиты',
        sub: 'Расчёт платежа и графика',
        hint: 'Кредиты',
        href: '/loans'
      },
      {
        group: 'Разделы',
        cat: 'Действия',
        icon: 'swap',
        title: 'Курсы валют',
        sub: 'Конвертер и курсы банка',
        hint: 'Курсы',
        href: '/rates'
      },
      {
        group: 'Разделы',
        cat: 'Действия',
        icon: 'lock',
        title: 'Войти в интернет-банк',
        sub: 'Логин и пароль',
        hint: 'Вход',
        href: '/login'
      }
    ];
  }
  if (user.role_code !== 'client') {
    return navFor(user).map((i) => ({
      group: 'Разделы',
      cat: 'Действия',
      icon: STAFF_ICONS[i.href] ?? 'chevron',
      title: i.label,
      sub: '',
      hint: 'Раздел',
      href: i.href
    }));
  }
  const items = [
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'transfer',
      title: 'Перевод клиенту банка',
      sub: 'По номеру счёта, с подтверждением кодом',
      hint: 'Переводы',
      href: '/transfers/new?kind=client'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'swap',
      title: 'Перевод между своими счетами',
      sub: 'Мгновенно, с конвертацией',
      hint: 'Переводы',
      href: '/transfers/new?kind=own'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'out',
      title: 'Перевод в другой банк',
      sub: 'Через клиринг',
      hint: 'Переводы',
      href: '/transfers/interbank'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'coins',
      title: 'Вклады',
      sub: 'Открыть вклад, рассчитать доход',
      hint: 'Вклады',
      href: '/deposits'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'percent',
      title: 'Кредиты',
      sub: 'Расчёт графика и заявка',
      hint: 'Кредиты',
      href: '/loans'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'plus',
      title: 'Открыть счёт',
      sub: 'BYN, USD, EUR, RUB, CNY',
      hint: 'Счета',
      href: '/accounts/new'
    },
    {
      group: 'Быстрые действия',
      cat: 'Действия',
      icon: 'cash',
      title: 'Курсы валют',
      sub: 'Конвертер',
      hint: 'Курсы',
      href: '/rates'
    }
  ];
  for (const c of await paymentService.catalog.categories()) {
    items.push({
      group: 'Каталог платежей',
      cat: 'Каталог',
      icon: payIcon(c.name),
      title: c.name,
      sub: c.hint,
      hint: 'Платежи',
      href: `/payments/catalog/${c.id}`
    });
  }
  for (const p of await paymentService.catalog.providers({})) {
    items.push({
      group: 'Каталог платежей',
      cat: 'Каталог',
      icon: payIcon(p.category_name),
      title: p.name,
      sub: p.category_name,
      hint: 'Оплатить',
      href: `/payments/pay/${p.id}`
    });
  }
  const client = await clientModel.findByUserId(user.id);
  if (client) {
    for (const a of await accountService.listForClient(client.id)) {
      items.push({
        group: 'Мои данные',
        cat: 'Счета',
        icon: 'wallet',
        currency: a.currency,
        title: a.title,
        sub: formatIban(a.iban),
        hint: `${formatAmount(a.balance)} ${a.currency}`,
        href: `/accounts/${a.id}`
      });
    }
  }
  for (const c of await cardService.listForClient(user.id)) {
    items.push({
      group: 'Мои данные',
      cat: 'Карты',
      icon: 'card',
      title: `Карта ${c.last4}`,
      sub: `${cardService.SYSTEMS[c.system]}, до ${c.expires}`,
      hint: 'Карты',
      href: `/cards/${c.id}`
    });
  }
  return items;
}
