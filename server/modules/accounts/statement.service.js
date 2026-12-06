import { pool } from '../../db/pool.js';
import { currentBankDate } from '../../shared/bank-date.js';
import { AppError, ValidationError } from '../../shared/errors.js';
import { addDays } from '../../shared/dates.js';
import * as accountModel from './account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as documentModel from '../ledger/document.model.js';

/**
 * Выписка по счёту за период (даты включительно): входящий остаток, операции с накопительным остатком, итоги.
 * Входящий остаток считается по проводкам до начала периода, поэтому выписка не зависит от кэша остатка.
 * @param {number} userId
 * @param {number} accountId
 * @param {{from?:string, to?:string}} [period] по умолчанию последние 30 дней
 */
export async function getStatement(userId, accountId, period = {}) {
  const client = await clientModel.findByUserId(userId);
  const account = client ? await accountModel.findById(accountId) : null;
  if (!account || account.owner_client_id !== client.id) throw new AppError('Счёт не найден', 404);

  const today = await currentBankDate();
  const to = period.to || today;
  const from = period.from || addDays(to, -30);
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(from) || !dateRe.test(to))
    throw new ValidationError({ from: 'Укажите период в формате ГГГГ-ММ-ДД' });
  if (from > to) throw new ValidationError({ from: 'Дата начала позже даты окончания' });

  const opening = await documentModel.balanceFromPostings(pool, accountId, from);
  const rows = await documentModel.postingsForPeriod(pool, accountId, from, to);

  let running = opening;
  const operations = rows.map((r) => {
    running += r.signed;
    return {
      date: String(r.bank_date).slice(0, 10),
      type: r.type,
      description: r.description || r.type,
      amount: r.signed,
      balance: running
    };
  });
  const credit = operations.filter((o) => o.amount > 0).reduce((t, o) => t + o.amount, 0);
  const debit = operations.filter((o) => o.amount < 0).reduce((t, o) => t + o.amount, 0);
  return { account, client, from, to, today, opening, closing: running, credit, debit, operations };
}

/** Справка об остатке на счёте на текущую банковскую дату. */
export async function getCertificate(userId, accountId) {
  const s = await getStatement(userId, accountId);
  return {
    account: s.account,
    client: s.client,
    date: s.today,
    balance: s.closing,
    held: await accountModel.heldAmount(pool, accountId)
  };
}
