import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as dashboardModel from './dashboard.model.js';
import * as ratesService from '../rates/rates.service.js';
import * as depositService from '../deposits/deposit.service.js';
import * as loanService from '../loans/loan.service.js';
import { CURRENCIES } from '../../shared/currencies.js';

/** Главная гостя - лучшая ставка по вкладам, самая низкая по кредитам и курсы банка. */
export async function forGuest() {
  const deposits = await depositService.listProducts();
  const loans = await loanService.listProducts();
  return {
    maxDepositRate: Math.max(...deposits.map((d) => Number(d.rate_percent))),
    minLoanRate: Math.min(...loans.map((l) => Number(l.rate_percent))),
    rates: await ratesService.bankRates()
  };
}

/**
 * Данные главной страницы клиента - остатки, последние операции, сводки по продуктам, курсы.
 * Всё считается по базе в момент открытия страницы.
 */
export async function forClient(userId) {
  const client = await clientModel.findByUserId(userId);
  if (!client) return { client: null };
  const accounts = (await accountModel.listByClient(client.id)).filter((a) => a.kind !== 'loan');

  // «Всего на счетах» - все показанные рядом счета, включая вклады, валюты по официальному курсу в BYN
  const toByn = await ratesService.officialConverter();
  const totalByn = accounts.reduce((t, a) => t + toByn(a.currency, a.balance), 0);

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
    rates: (await ratesService.spreads())
      .filter((r) => r.rate !== null)
      .sort((a, b) => CURRENCIES.indexOf(a.currency) - CURRENCIES.indexOf(b.currency))
  };
}
