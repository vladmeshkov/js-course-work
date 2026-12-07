import { config } from '../../config/index.js';
import { isDuplicate, withTransaction } from '../../db/pool.js';
import { buildIban } from '../../shared/iban.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import * as clientModel from '../clients/client.model.js';
import * as userModel from '../auth/user.model.js';
import * as accountModel from './account.model.js';
import * as auditService from '../audit/audit.service.js';
import { isCurrency } from '../../shared/currencies.js';
import { notifyAccountOwner } from '../notifications/notification.service.js';

/** Коды балансовых счетов (первые 4 символа номера счёта в IBAN). */
export const BALANCE_CODES = {
  current: '2400',
  savings: '2420',
  deposit: '2600',
  loan: '2200',
  cash: '1010',
  income: '6000',
  expense: '7000',
  correspondent: '1100',
  conversion: '1210',
  capital: '5000',
  provider: '3300'
};

const CLIENT_KINDS = {
  current: 'Текущий счёт',
  savings: 'Накопительный счёт'
};
const CLIENT_KINDS_LIST = Object.keys(CLIENT_KINDS);
/** Не больше 10 текущих и накопительных счетов у клиента. */
const MAX_CLIENT_ACCOUNTS = 10;

/**
 * Открывает счёт клиента.
 * @param {import('../../db/pool.js').Db} db клиент транзакции
 * @param {{clientId:number, kind:'current'|'savings', currency:string, userId?:number}} p
 */
export async function openClientAccount(db, { clientId, kind, currency, userId }) {
  if (!Object.hasOwn(CLIENT_KINDS, String(kind))) throw new BusinessError('Неизвестный вид счёта');
  const number = await accountModel.nextNumber(db);
  const account = await accountModel.insert(db, {
    iban: buildIban(config.bankCode, BALANCE_CODES[kind], number),
    ownerClientId: clientId,
    balanceCode: BALANCE_CODES[kind],
    kind,
    title: `${CLIENT_KINDS[kind]}, ${currency}`,
    currency
  });
  await auditService.log(
    { userId, action: 'account.open', entity: 'account', entityId: account.id, details: { currency, kind } },
    db
  );
  return account;
}

/**
 * Открывает внутренний счёт банка (касса, доходы, расходы) для валюты.
 * Если такой счёт уже есть, возвращает его.
 */
export async function ensureInternalAccount(db, purpose, currency) {
  const existing = await accountModel.findByPurpose(db, purpose, currency);
  if (existing) return existing;
  const code = BALANCE_CODES[purpose] ?? (purpose.startsWith('provider_') ? BALANCE_CODES.provider : undefined);
  if (!code) throw new Error(`Неизвестное назначение счёта: ${purpose}`);
  const number = await accountModel.nextNumber(db);
  try {
    return await accountModel.insert(db, {
      iban: buildIban(config.bankCode, code, number),
      balanceCode: code,
      kind: 'internal',
      title: `Внутренний счёт: ${purpose}, ${currency}`,
      purpose,
      currency
    });
  } catch (error) {
    // счёт одновременно открыла другая операция (первый платёж поставщику): берётся её счёт
    if (!isDuplicate(error)) throw error;
    return accountModel.findByPurpose(db, purpose, currency);
  }
}

export function listForClient(clientId) {
  return accountModel.listByClient(clientId);
}

/** Анкета клиента пользователя. Без анкеты (сотрудник, ошибка данных) ответ 404. */
export async function clientOf(userId) {
  const client = await clientModel.findByUserId(userId);
  if (!client) throw new NotFoundError('Клиент не найден');
  return client;
}

/**
 * Счета пользователя, с которых можно платить и переводить: текущие и накопительные, при необходимости в одной валюте.
 * @param {number} userId
 * @param {{currency?:string}} [filter]
 */
export async function operationalAccounts(userId, { currency } = {}) {
  const client = await clientOf(userId);
  return (await listForClient(client.id)).filter(
    (a) => ['current', 'savings'].includes(a.kind) && (!currency || a.currency === currency)
  );
}

/** Счёт клиента с последними операциями. Чужой счёт выглядит как несуществующий. */
export async function getWithOperations(userId, accountId) {
  const client = await clientOf(userId);
  const account = await accountModel.findById(accountId);
  if (!account || account.owner_client_id !== client.id) throw new NotFoundError();
  const held = await accountModel.heldAmount(undefined, account.id);
  return { account: { ...account, held }, operations: await accountModel.operations(account.id) };
}

/**
 * Арест или блокировка счёта: списание запрещено, зачисление разрешено.
 * @param {number} operatorId
 * @param {number} accountId
 * @param {boolean} frozen
 * @param {string} reason
 */
export async function setFrozen(operatorId, accountId, frozen, reason) {
  if (frozen && !String(reason ?? '').trim()) throw new BusinessError('Укажите основание блокировки');
  reason = String(reason ?? '')
    .trim()
    .slice(0, 300);
  return withTransaction(async (db) => {
    const account = await accountModel.lock(db, accountId);
    if (!account || account.kind === 'internal') throw new BusinessError('Счёт не найден');
    if (account.status === 'closed') throw new BusinessError('Счёт закрыт');
    await accountModel.setStatus(db, accountId, frozen ? 'frozen' : 'open');
    await auditService.log(
      {
        userId: operatorId,
        action: frozen ? 'account.freeze' : 'account.unfreeze',
        entity: 'account',
        entityId: accountId,
        details: { reason: String(reason ?? '').trim() }
      },
      db
    );
    await notifyAccountOwner(
      accountId,
      {
        type: 'account',
        title: frozen ? 'Счёт заблокирован' : 'Счёт разблокирован',
        body: frozen ? `Основание: ${String(reason).trim()}` : 'Операции по счёту снова доступны.',
        link: `/accounts/${accountId}`
      },
      db
    );
  });
}

export const searchAccounts = (text) => accountModel.search(text);

/**
 * Открытие дополнительного счёта по заявке клиента.
 * @param {number} userId
 * @param {{kind:string, currency:string}} p
 */
export async function openForUser(userId, { kind, currency }) {
  const client = await clientModel.findByUserId(userId);
  if (!client || client.kyc_status !== 'verified')
    throw new BusinessError('Счета открываются после проверки анкеты сотрудником банка');
  const errors = {};
  if (!Object.hasOwn(CLIENT_KINDS, String(kind))) errors.kind = 'Выберите вид счёта';
  if (!isCurrency(currency)) errors.currency = 'Выберите валюту';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withTransaction(async (db) => {
    // счёт считается под блокировкой пользователя: два одновременных запроса не превысят предел
    await userModel.lock(db, userId);
    const own = (await accountModel.listByClient(client.id, db)).filter((a) => CLIENT_KINDS_LIST.includes(a.kind));
    if (own.length >= MAX_CLIENT_ACCOUNTS) throw new BusinessError('Достигнуто предельное число счетов');
    return openClientAccount(db, { clientId: client.id, kind, currency, userId });
  });
}

/** Закрытие счёта: только с нулевым остатком и без привязок (карты, вклады, кредиты, холды). */
export async function closeForUser(userId, accountId) {
  const client = await clientModel.findByUserId(userId);
  return withTransaction(async (db) => {
    const account = await accountModel.lock(db, accountId);
    if (!client || !account || account.owner_client_id !== client.id || !['current', 'savings'].includes(account.kind))
      throw new BusinessError('Счёт не найден');
    if (account.status !== 'open') throw new BusinessError('Закрыть можно только действующий счёт');
    if (account.balance !== 0) throw new BusinessError('Закрыть можно только счёт с нулевым остатком');
    const blocker = await accountModel.closeBlocker(db, accountId);
    if (blocker) throw new BusinessError(blocker);
    await accountModel.close(db, accountId);
    await auditService.log({ userId, action: 'account.close', entity: 'account', entityId: accountId }, db);
  });
}
