import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as dashboardModel from './dashboard.model.js';
import * as ratesService from '../rates/rates.service.js';
import * as settingsService from '../settings/settings.service.js';

/**
 * Данные главной страницы клиента: остатки, последние операции, сводки по продуктам, курсы.
 * Всё считается по базе в момент открытия страницы.
 */
export async function forClient(userId) {
  const client = await clientModel.findByUserId(userId);
  if (!client) return { client: null };
  const accounts = (await accountModel.listByClient(client.id)).filter((a) => a.kind !== 'loan');

  // «Всего на счетах»: текущие и накопительные, валюты по официальному курсу в BYN
  let totalByn = 0;
  for (const a of accounts.filter((x) => ['current', 'savings'].includes(x.kind))) {
    totalByn += await ratesService.toBynOfficial(a.currency, a.balance);
  }

  return {
    client,
    accounts,
    totalByn,
    operations: await dashboardModel.recentOperations(accounts.map((a) => a.id)),
    cards: await dashboardModel.countCards(client.id),
    cardLast4: await dashboardModel.lastCard(client.id),
    deposits: await dashboardModel.depositsSummary(client.id),
    loans: await dashboardModel.loansSummary(client.id),
    nextPayment: await dashboardModel.nextLoanPayment(client.id),
    ...(await dashboardModel.bestRates()),
    rates: (await settingsService.spreads())
      .filter((r) => r.rate !== null)
      .sort(
        (a, b) => ['USD', 'EUR', 'RUB', 'CNY'].indexOf(a.currency) - ['USD', 'EUR', 'RUB', 'CNY'].indexOf(b.currency)
      )
  };
}
