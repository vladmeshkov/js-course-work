import { withTransaction } from '../../db/pool.js';
import { formatAmount } from '../../shared/money.js';
import { BusinessError, ValidationError } from '../../shared/errors.js';
import * as accountModel from './account.model.js';
import { clientOf, ensureInternalAccount } from './account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notifyAccountOwner, money } from '../notifications/notification.service.js';
import * as ledgerService from '../ledger/ledger.service.js';

/** Учебное пополнение: источники средств и предельная сумма одной операции (в копейках). */
export const TOPUP_SOURCES = {
  card: 'с карты другого банка',
  erip: 'через ЕРИП',
  cash: 'наличными в банкомате'
};
export const TOPUP_LIMIT = 500_000_00;

/**
 * Пополнение своего счёта (учебный режим): Дт корреспондентский счёт банка, Кт счёт клиента.
 * Реквизиты карты не запрашиваются, деньги поступают как из внешней системы.
 * @param {number} userId
 * @param {number} accountId
 * @param {{amount:number, source:string, key?:string}} p
 */
export async function topup(userId, accountId, { amount, source, key }) {
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  else if (amount > TOPUP_LIMIT) errors.amount = `Не больше ${formatAmount(TOPUP_LIMIT)} за одну операцию`;
  if (!Object.hasOwn(TOPUP_SOURCES, String(source))) errors.source = 'Выберите способ пополнения';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  // ключ повтора приходит от клиента: только короткая строка без спецсимволов (столбец idempotency_key 120 символов)
  if (key !== undefined && (typeof key !== 'string' || !/^[\w-]{8,64}$/.test(key)))
    throw new BusinessError('Обновите страницу и повторите пополнение');
  const client = await clientOf(userId);
  const account = await accountModel.findById(accountId);
  if (!account || account.owner_client_id !== client.id || !['current', 'savings'].includes(account.kind))
    throw new BusinessError('Счёт не найден');
  if (account.status === 'closed') throw new BusinessError('Счёт закрыт');

  return withTransaction(async (db) => {
    const corr = await ensureInternalAccount(db, 'correspondent', account.currency);
    const { documentId, duplicate } = await ledgerService.post(
      {
        type: 'topup',
        description: `Пополнение счёта: ${TOPUP_SOURCES[source]}`,
        initiatedBy: userId,
        idempotencyKey: key ? `topup:${userId}:${key}` : undefined,
        entries: [{ debit: corr.id, credit: account.id, amount, currency: account.currency }]
      },
      db
    );
    // повтор той же отправки формы: деньги уже зачислены, журнал и уведомление второй раз не пишутся
    if (duplicate) return { documentId, accountId: account.id, duplicate: true };
    await auditService.log(
      { userId, action: 'account.topup', entity: 'account', entityId: account.id, details: { amount, source } },
      db
    );
    await notifyAccountOwner(
      account.id,
      {
        type: 'account',
        title: 'Счёт пополнен',
        body: money(amount, account.currency),
        link: `/accounts/${account.id}`
      },
      db
    );
    return { documentId, accountId: account.id };
  });
}
