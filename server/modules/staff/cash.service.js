import { withTransaction } from '../../db/pool.js';
import { BusinessError, ValidationError } from '../../shared/errors.js';
import { cleanIban, isValidIban } from '../../shared/iban.js';
import * as accountModel from '../accounts/account.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notifyAccountOwner } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import { idempotencyKey } from '../../shared/validate.js';
import * as ledgerService from '../ledger/ledger.service.js';

/**
 * Кассовая операция операциониста - взнос наличных (Дт касса, Кт счёт клиента) или выдача (Дт счёт клиента, Кт касса).
 * @param {number} operatorId
 * @param {{iban:string, amount:number, direction:'in'|'out', key?:string}} p key - ключ идемпотентности, повтор формы не проведёт операцию дважды
 */
export async function cashOperation(operatorId, { iban, amount, direction, key }) {
  const requestKey = idempotencyKey('cash', operatorId, key);
  const account = await checkForm({ iban, amount, direction });
  if (account.status === 'closed') throw new BusinessError('Счёт закрыт');

  return withTransaction(async (db) => {
    const cash = await ensureInternalAccount(db, 'cash', account.currency);
    const entry =
      direction === 'in'
        ? { debit: cash.id, credit: account.id, amount, currency: account.currency }
        : { debit: account.id, credit: cash.id, amount, currency: account.currency };
    const { documentId, duplicate } = await ledgerService.post(
      {
        type: direction === 'in' ? 'cash_in' : 'cash_out',
        description: direction === 'in' ? 'Взнос наличных' : 'Выдача наличных',
        initiatedBy: operatorId,
        idempotencyKey: requestKey,
        entries: [entry]
      },
      db
    );
    if (duplicate) return { documentId, account, duplicate: true };
    await auditService.log(
      {
        userId: operatorId,
        action: `cash.${direction}`,
        entity: 'account',
        entityId: account.id,
        details: { amount, currency: account.currency }
      },
      db
    );
    await notifyAccountOwner(
      account.id,
      {
        type: 'account',
        title: direction === 'in' ? 'Взнос наличных' : 'Выдача наличных',
        body: money(amount, account.currency),
        link: `/accounts/${account.id}`
      },
      db
    );
    return { documentId, account };
  });
}

/** Проверка формы кассы - все ошибки полей одним списком. Возвращает счёт клиента. */
async function checkForm({ iban, amount, direction }) {
  const errors = {};
  const clean = cleanIban(iban);
  let account = null;
  if (!isValidIban(clean)) errors.iban = 'Неверный номер счёта: проверьте символы и контрольные цифры';
  else {
    account = await accountModel.findByIban(clean);
    if (!account || !['current', 'savings'].includes(account.kind)) errors.iban = 'Счёт клиента не найден';
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  if (!['in', 'out'].includes(direction)) errors.direction = 'Выберите операцию';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return account;
}
