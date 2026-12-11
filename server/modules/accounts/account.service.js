/*
 * Счета клиентов и внутренние счета банка - открытие, блокировка, закрытие.
 * Деньги здесь не двигаются - остаток меняют только проводки ledger.post.
 */
import { config } from '../../config/index.js';
import { isDuplicate, withTransaction } from '../../db/pool.js';
import { buildIban } from '../../shared/iban.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import * as clientModel from '../clients/client.model.js';
import * as userModel from '../auth/user.model.js';
import { clientOf } from '../clients/client.service.js';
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

/** Названия балансовых счетов для отчётов (оборотно-сальдовая ведомость). */
export const BALANCE_NAMES = {
  [BALANCE_CODES.cash]: 'Касса',
  [BALANCE_CODES.correspondent]: 'Корреспондентский счёт, расчёты по картам',
  [BALANCE_CODES.conversion]: 'Счета конвертации',
  [BALANCE_CODES.loan]: 'Ссудные счета (кредиты клиентов)',
  [BALANCE_CODES.current]: 'Текущие счета физических лиц',
  [BALANCE_CODES.savings]: 'Накопительные счета',
  [BALANCE_CODES.deposit]: 'Вклады физических лиц',
  [BALANCE_CODES.provider]: 'Расчёты с поставщиками услуг',
  [BALANCE_CODES.capital]: 'Уставный фонд',
  [BALANCE_CODES.income]: 'Доходы банка',
  [BALANCE_CODES.expense]: 'Расходы банка (проценты по вкладам)'
};

const CLIENT_KINDS = {
  current: 'Текущий счёт',
  savings: 'Накопительный счёт'
};
const CLIENT_KINDS_LIST = Object.keys(CLIENT_KINDS);
// Больше 10 текущих и накопительных счетов клиенту не нужно, а лимит защищает от случайных кликов.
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
 * Проверка счёта списания клиента - его собственный текущий или накопительный счёт, открыт, в нужной валюте.
 * Заблокированный банком счёт получает отдельный текст.
 * @param {{owner_client_id:number, status:string, currency:string, kind:string} | undefined} account
 * @param {number} clientId
 * @param {{ currency?: string, message?: string }} [options] message - текст, когда счёт не подходит
 * @returns {string | null} текст ошибки для поля формы или null
 */
export function debitAccountError(account, clientId, { currency, message } = {}) {
  const fallback = message ?? (currency ? `Выберите счёт в ${currency}` : 'Выберите счёт списания');
  if (!account || account.owner_client_id !== clientId || !CLIENT_KINDS_LIST.includes(account.kind)) return fallback;
  if (account.status === 'frozen') return 'Счёт заблокирован банком: списания с него запрещены';
  if (account.status !== 'open' || (currency && account.currency !== currency)) return fallback;
  return null;
}

/**
 * Открывает счёт продукта клиента (вклад, ссудный счёт) - номер по балансовому счёту вида, без записи в журнал
 * (её делает операция продукта).
 * @param {import('../../db/pool.js').Db} db
 * @param {{clientId:number, kind:'deposit'|'loan', title:string, currency:string}} p
 */
export async function openProductAccount(db, { clientId, kind, title, currency }) {
  const code = BALANCE_CODES[kind];
  if (!code || CLIENT_KINDS_LIST.includes(kind)) throw new Error(`Неизвестный вид счёта продукта: ${kind}`);
  const number = await accountModel.nextNumber(db);
  return accountModel.insert(db, {
    iban: buildIban(config.bankCode, code, number),
    ownerClientId: clientId,
    balanceCode: code,
    kind,
    title,
    currency
  });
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
    // Такой же счёт в эту секунду открыла другая операция (например, два первых платежа одному поставщику).
    // Ничего страшного - берём её счёт.
    if (!isDuplicate(error)) throw error;
    return accountModel.findByPurpose(db, purpose, currency);
  }
}

export function listForClient(clientId) {
  return accountModel.listByClient(clientId);
}

export { clientOf };

/**
 * Счета пользователя, с которых можно платить и переводить - текущие и накопительные.
 * Если задана валюта, только в ней.
 * @param {number} userId
 * @param {{currency?:string}} [filter]
 */
export async function operationalAccounts(userId, { currency } = {}) {
  const client = await clientOf(userId);
  return (await listForClient(client.id)).filter(
    (a) => CLIENT_KINDS_LIST.includes(a.kind) && (!currency || a.currency === currency)
  );
}

/**
 * Счета для выбора в формах (откуда списать, куда зачислить) - только поля, нужные странице.
 * @param {number} userId
 * @param {{currency?: string}} [filter]
 */
export async function formAccounts(userId, filter) {
  return (await operationalAccounts(userId, filter)).map((a) => ({
    id: a.id,
    title: a.title,
    iban: a.iban,
    currency: a.currency,
    balance: a.balance,
    held: Number(a.held || 0),
    status: a.status
  }));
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
 * Операционист блокирует счёт (арест, подозрение) или снимает блокировку.
 * У заблокированного счёта нельзя списывать, но зачислять на него можно.
 * @param {number} operatorId
 * @param {number} accountId
 * @param {boolean} frozen
 * @param {string} reasonText основание, обязательно при блокировке
 */
export async function setFrozen(operatorId, accountId, frozen, reasonText) {
  const reason = String(reasonText ?? '')
    .trim()
    .slice(0, 300);
  if (frozen && !reason) throw new BusinessError('Укажите основание блокировки');
  return withTransaction(async (db) => {
    const account = await accountModel.lock(db, accountId);
    if (!account || account.kind === 'internal') throw new NotFoundError('Счёт не найден');
    if (account.status === 'closed') throw new BusinessError('Счёт закрыт');
    await accountModel.setStatus(db, accountId, frozen ? 'frozen' : 'open');
    await auditService.log(
      {
        userId: operatorId,
        action: frozen ? 'account.freeze' : 'account.unfreeze',
        entity: 'account',
        entityId: accountId,
        details: { reason }
      },
      db
    );
    await notifyAccountOwner(
      accountId,
      {
        type: 'account',
        title: frozen ? 'Счёт заблокирован' : 'Счёт разблокирован',
        body: frozen ? `Основание: ${reason}` : 'Операции по счёту снова доступны.',
        link: `/accounts/${accountId}`
      },
      db
    );
  });
}

/** Поиск счетов сотрудником - пробелы в номере не важны, короче двух символов не ищем. */
export function searchAccounts(text) {
  const clean = String(text ?? '')
    .replace(/\s/g, '')
    .toLowerCase();
  return clean.length < 2 ? [] : accountModel.search(clean);
}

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
    // Считаем счета под блокировкой пользователя, иначе два одновременных запроса вместе превысят предел.
    await userModel.lock(db, userId);
    const own = (await accountModel.listByClient(client.id, db)).filter((a) => CLIENT_KINDS_LIST.includes(a.kind));
    if (own.length >= MAX_CLIENT_ACCOUNTS) throw new BusinessError('Достигнуто предельное число счетов');
    return openClientAccount(db, { clientId: client.id, kind, currency, userId });
  });
}

/** Тексты для клиента по коду причины, мешающей закрыть счёт (accountModel.closeBlocker). */
const CLOSE_BLOCKER_TEXT = {
  holds: 'На счёте есть зарезервированные суммы',
  card: 'К счёту привязана карта: сначала закройте её',
  deposit: 'Счёт связан с действующим вкладом',
  loan: 'Счёт связан с действующим кредитом',
  autopayment: 'К счёту привязан автоплатёж'
};

/** Закрытие счёта - только с нулевым остатком и без привязок (карты, вклады, кредиты, холды). */
export async function closeForUser(userId, accountId) {
  const client = await clientModel.findByUserId(userId);
  return withTransaction(async (db) => {
    const account = await accountModel.lock(db, accountId);
    const own = client && account && account.owner_client_id === client.id && CLIENT_KINDS_LIST.includes(account.kind);
    if (!own) throw new NotFoundError('Счёт не найден');
    if (account.status !== 'open') throw new BusinessError('Закрыть можно только действующий счёт');
    if (account.balance !== 0) throw new BusinessError('Закрыть можно только счёт с нулевым остатком');
    const blocker = await accountModel.closeBlocker(db, accountId);
    if (blocker) throw new BusinessError(CLOSE_BLOCKER_TEXT[blocker]);
    await accountModel.close(db, accountId);
    await auditService.log({ userId, action: 'account.close', entity: 'account', entityId: accountId }, db);
  });
}
