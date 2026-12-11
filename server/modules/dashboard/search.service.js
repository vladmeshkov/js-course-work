import { navFor } from '../auth/navigation.js';
import * as clientModel from '../clients/client.model.js';
import * as accountService from '../accounts/account.service.js';
import * as cardService from '../cards/card.service.js';
import { categoryIcons } from '../payments/catalog.content.js';
import * as paymentService from '../payments/payment.service.js';
import { CLIENT_ACTIONS, GUEST_ITEMS, STAFF_ICONS } from './search.content.js';
import { isClient } from '../../shared/roles.js';

/** Линейный значок категории платежей. */
const payIcon = (name) => categoryIcons(name).line;

/**
 * Индекс быстрого поиска из шапки - разделы, действия, каталог платежей, счета и карты клиента.
 * Индекс отдаётся целиком, отбор по введённому тексту делает браузер.
 * @returns {Promise<{group: string, cat: string, icon: string, currency?: string, title: string, sub: string, hint: string, href: string}[]>}
 */
export async function buildIndex(user) {
  if (!user) return GUEST_ITEMS;
  if (!isClient(user)) {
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
  const items = [...CLIENT_ACTIONS];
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
        // номер и остаток форматирует клиент
        iban: a.iban,
        balance: a.balance,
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
