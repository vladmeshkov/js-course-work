// Переводы внутри банка: между своими счетами (с конвертацией, если валюты разные) и другому клиенту по IBAN.
//
// Путь перевода такой:
//   1. проверяем форму и счета;
//   2. считаем сумму в рублях, комиссию и проверяем суточный лимит;
//   3. антифрод решает: провести сразу, попросить код или задержать на проверку;
//   4. проводим деньги двойной записью и пишем аудит.
// Между своими счетами код и комиссия не нужны.

import { checkFxPosition } from '../ledger/liquidity.service.js';
import { withTransaction, pool } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { cleanIban, isValidIban } from '../../shared/iban.js';
import { percentOf, money } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as settingsModel from '../settings/settings.model.js';
import * as transferModel from './transfer.model.js';
import * as holdModel from '../ledger/hold.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import * as otpService from '../auth/otp.service.js';
import * as ratesService from '../rates/rates.service.js';
import * as fraudService from '../fraud/fraud.service.js';
import { notify, notifyAccountOwner } from '../notifications/notification.service.js';
import { requireVerified } from '../clients/client.service.js';

// С каких счетов можно переводить и на какие зачислять (не кредитные и не служебные).
const PAYMENT_KINDS = ['current', 'savings'];

// Антифрод не проверяет переводы между своими счетами: им всегда «можно».
const SAFE = { score: 0, reasons: [], decision: 'allow', special: false };

const verifiedClient = (userId) => requireVerified(userId, 'Операции доступны после проверки анкеты сотрудником банка');

const otpPurpose = (intentId) => `transfer:${intentId}`;

/**
 * Создаёт перевод. Если нужен код подтверждения, возвращает заявку и код, иначе сразу проводит.
 * @param {number} userId
 * @param {{kind:'own'|'client', fromAccountId:number, toAccountId?:number, toIban?:string, amount:number, comment?:string}} input
 * @returns {Promise<{intent:any, otpCode?:string, executed:boolean, review?:boolean}>}
 */
export async function createTransfer(userId, input) {
  const client = await verifiedClient(userId);
  const { from, to } = await checkForm(client, input);
  const toClient = input.kind === 'client';

  const amountByn = await ratesService.toBynOfficial(from.currency, input.amount);
  // Пара копеек в рублях или юанях при пересчёте в BYN даёт ноль: такой перевод не пропустит ни лимит, ни база.
  if (amountByn <= 0) throw new ValidationError({ amount: 'Сумма слишком мала для перевода' });

  const feePercent = toClient ? await settingsModel.getNumber('transfer.fee_percent') : 0;
  const fee = percentOf(input.amount, feePercent);

  // Лимит проверяем уже здесь, чтобы клиент сразу увидел отказ. Окончательная проверка будет при проведении.
  if (toClient) await checkDailyLimit(userId, amountByn);

  const risk = toClient
    ? await fraudService.evaluate({ userId, clientId: client.id, toAccountId: to.id, amountByn })
    : SAFE;
  const intentData = {
    userId,
    kind: input.kind,
    fromAccountId: from.id,
    toAccountId: to.id,
    amount: input.amount,
    amountByn,
    fee,
    comment: String(input.comment ?? '')
      .trim()
      .slice(0, 140)
  };

  if (risk.decision === 'review') {
    const intent = await holdForReview(intentData, from, risk);
    return { intent: { ...intent, status: 'review' }, executed: false, review: true };
  }

  const intent = await transferModel.insertIntent(pool, intentData);
  if (risk.decision === 'confirm' || risk.special) await fraudService.recordCase(pool, intent, risk);

  const otpThreshold = await settingsModel.getNumber('transfer.otp_threshold');
  const needsCode = toClient && (amountByn >= otpThreshold || risk.decision === 'confirm');
  if (needsCode) {
    const otpCode = await otpService.issue(userId, otpPurpose(intent.id));
    await auditService.log({ userId, action: 'transfer.otp_sent', entity: 'transfer', entityId: intent.id });
    return { intent, otpCode, executed: false };
  }

  await executeIntent(userId, intent.id);
  return { intent, executed: true };
}

/**
 * Проверяет форму перевода и находит оба счёта. Все ошибки собираются разом,
 * чтобы клиент исправил форму за один заход, а не по одному полю.
 */
async function checkForm(client, input) {
  const errors = {};
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) errors.amount = 'Введите сумму больше нуля';

  const from = await accountModel.findById(input.fromAccountId);
  const fromUsable =
    from && from.owner_client_id === client.id && from.status === 'open' && PAYMENT_KINDS.includes(from.kind);
  if (!fromUsable) {
    const frozen = from?.owner_client_id === client.id && from.status === 'frozen';
    errors.fromAccountId = frozen ? 'Счёт заблокирован банком: списания с него запрещены' : 'Выберите счёт списания';
  }

  let to = null;
  const canReceive = (account) => account && account.status !== 'closed' && PAYMENT_KINDS.includes(account.kind);
  if (input.kind === 'own') {
    to = await accountModel.findById(input.toAccountId);
    if (!canReceive(to) || to.owner_client_id !== client.id) errors.toAccountId = 'Выберите счёт зачисления';
  } else {
    const iban = cleanIban(input.toIban);
    if (!isValidIban(iban)) {
      errors.toIban = 'Неверный номер счёта: проверьте символы и контрольные цифры';
    } else {
      to = await accountModel.findByIban(iban);
      if (!canReceive(to)) errors.toIban = 'Счёт получателя не найден в банке';
    }
  }

  const accountsOk = !errors.fromAccountId && !errors.toAccountId && !errors.toIban;
  if (accountsOk && to.id === from.id) {
    if (input.kind === 'own') errors.toAccountId = 'Счета списания и зачисления совпадают';
    else errors.toIban = 'Это номер счёта списания. Укажите счёт получателя';
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { from, to };
}

/**
 * Подозрительный перевод не проводим, а откладываем: деньги на счёте резервируются (холд),
 * а решение принимает специалист по мониторингу.
 */
function holdForReview(intentData, from, risk) {
  const { userId, amount, fee, amountByn } = intentData;
  return withTransaction(async (db) => {
    await transferModel.lockUser(db, userId);
    await checkDailyLimit(userId, amountByn, db);

    const account = (await accountModel.lockAll(db, [from.id])).get(from.id);
    const held = await accountModel.heldAmount(db, from.id);
    if (account.status !== 'open') throw new BusinessError('Счёт заблокирован: списание запрещено');
    const available = account.balance - held - account.min_balance;
    if (available < amount + fee) throw new BusinessError('Недостаточно средств на счёте', 'insufficient_funds');

    const intent = await transferModel.insertIntent(db, intentData);
    await transferModel.transition(intent.id, 'new', 'review', db);
    await holdModel.create(db, { accountId: from.id, amount: amount + fee, intentId: intent.id });
    await fraudService.recordCase(db, intent, risk);
    await auditService.log(
      { userId, action: 'transfer.held', entity: 'transfer', entityId: intent.id, details: { score: risk.score } },
      db
    );
    await notify(
      userId,
      {
        type: 'transfer',
        title: 'Перевод на проверке',
        body: `Перевод ${money(amount, from.currency)} задержан для проверки. Деньги на счёте зарезервированы.`,
        link: `/accounts/${from.id}`
      },
      db
    );
    return intent;
  });
}

/** Суточный лимит переводов другим людям (клиентам банка и в другие банки), в BYN. */
export async function checkDailyLimit(userId, amountByn, db = pool) {
  const limit = await settingsModel.getNumber('transfer.daily_limit', db);
  const sent = await transferModel.sentTodayByn(userId, db);
  if (sent + amountByn > limit) throw new BusinessError('Превышен суточный лимит переводов', 'daily_limit');
}

/** Сколько ещё живёт код подтверждения и сколько попыток осталось (для экрана подтверждения). */
export const codeStatus = (userId, intentId) => otpService.codeStatus(userId, otpPurpose(intentId));

/** Перевод вместе со счетами списания и зачисления (для экрана подтверждения). */
export async function getIntent(userId, intentId) {
  const intent = await findOwnIntent(userId, intentId);
  const [from, to] = await Promise.all([
    accountModel.findById(intent.from_account_id),
    accountModel.findById(intent.to_account_id)
  ]);
  return { intent, from, to };
}

async function findOwnIntent(userId, intentId) {
  const intent = await transferModel.findIntent(intentId, userId);
  if (!intent) throw new NotFoundError('Перевод не найден');
  return intent;
}

/** Клиент ввёл код подтверждения. */
export async function confirmTransfer(userId, intentId, code) {
  const intent = await findOwnIntent(userId, intentId);
  if (intent.status !== 'new') throw new BusinessError('Перевод уже обработан');
  if (new Date(intent.expires_at) < new Date()) {
    await transferModel.transition(intent.id, 'new', 'expired');
    throw new BusinessError('Время подтверждения истекло. Создайте перевод заново');
  }
  // Код проверяем до денежной транзакции: если код неверный, счётчик попыток должен сохраниться, а не откатиться.
  await otpService.verify(userId, otpPurpose(intent.id), code);
  return executeIntent(userId, intent.id);
}

/** Клиент передумал. Отменить можно только перевод, который ещё ждёт кода. */
export async function cancelTransfer(userId, intentId) {
  const intent = await transferModel.findIntent(intentId, userId);
  if (intent) await transferModel.transition(intent.id, 'new', 'cancelled');
}

/** Проводит перевод в своей транзакции. Повторный вызов для того же перевода ничего не делает. */
export function executeIntent(userId, intentId) {
  return withTransaction((db) => executeIntentIn(db, userId, intentId));
}

/**
 * Проводит перевод в транзакции вызывающего кода (так же его проводит специалист по мониторингу).
 * Лимит здесь проверяется ещё раз, уже под блокировкой пользователя: иначе два перевода,
 * созданных до подтверждения, вместе могли бы его превысить.
 * @param {{query: Function}} db
 */
export async function executeIntentIn(db, userId, intentId) {
  const intent = await transferModel.lockIntent(db, intentId, userId);
  if (!intent) throw new NotFoundError('Перевод не найден');
  if (intent.status === 'confirmed') return { documentId: intent.document_id, duplicate: true, intent };
  if (intent.status !== 'new') throw new BusinessError('Перевод уже обработан');
  if (intent.kind === 'client') {
    await transferModel.lockUser(db, userId);
    await checkDailyLimit(userId, intent.amount_byn, db);
  }

  const from = await accountModel.findById(intent.from_account_id, db);
  const to = await accountModel.findById(intent.to_account_id, db);
  const { entries, received } = await buildEntries(db, intent, from, to);

  const description =
    intent.comment || (intent.kind === 'own' ? 'Перевод между своими счетами' : 'Перевод клиенту банка');
  const { documentId } = await ledgerService.post(
    {
      type: intent.kind === 'own' ? 'transfer_own' : 'transfer_client',
      description,
      initiatedBy: userId,
      idempotencyKey: `transfer:${intent.id}`,
      entries
    },
    db
  );
  await transferModel.markConfirmed(db, intent.id, documentId);

  await notify(
    userId,
    {
      type: 'transfer',
      title: 'Перевод выполнен',
      body: `Списано ${money(intent.amount + intent.fee, from.currency)}. ${description}`,
      link: `/accounts/${from.id}`
    },
    db
  );
  if (intent.kind === 'client') {
    await notifyAccountOwner(
      to.id,
      {
        type: 'transfer',
        title: 'Поступил перевод',
        body: `${money(received, to.currency)}. ${description}`,
        link: `/accounts/${to.id}`
      },
      db
    );
  }
  await auditService.log(
    {
      userId,
      action: 'transfer.done',
      entity: 'transfer',
      entityId: intent.id,
      details: { kind: intent.kind, amount: intent.amount, currency: from.currency }
    },
    db
  );
  return { documentId, duplicate: false, intent };
}

/**
 * Проводки перевода. В одной валюте это одна проводка «со счёта на счёт».
 * С конвертацией деньги идут через счета конвертации банка: сумма уходит на счёт конвертации
 * в валюте списания, а с такого же счёта в валюте зачисления приходит получателю.
 * Комиссия - отдельной проводкой на доходы банка.
 */
async function buildEntries(db, intent, from, to) {
  const exchange = from.currency !== to.currency;
  const convFrom = exchange ? await ensureInternalAccount(db, 'conversion', from.currency) : null;
  const convTo = exchange ? await ensureInternalAccount(db, 'conversion', to.currency) : null;
  const income = intent.fee > 0 ? await ensureInternalAccount(db, 'income', from.currency) : null;

  // Блокируем сразу все счета операции, по возрастанию id. Тогда остатки, по которым ниже
  // проверяется валютная позиция, не поменяет параллельная конвертация.
  const involved = [from, to, convFrom, convTo, income].filter(Boolean);
  await accountModel.lockAll(
    db,
    involved.map((a) => a.id)
  );

  const entries = [];
  let received = intent.amount;
  if (!exchange) {
    entries.push({ debit: from.id, credit: to.id, amount: intent.amount, currency: from.currency });
  } else {
    received = await ratesService.convert({ from: from.currency, to: to.currency, amount: intent.amount }, db);
    if (received <= 0) throw new BusinessError('Сумма слишком мала для конвертации');
    await checkFxPosition(db, [
      { currency: from.currency, change: intent.amount },
      { currency: to.currency, change: -received }
    ]);
    entries.push({ debit: from.id, credit: convFrom.id, amount: intent.amount, currency: from.currency });
    entries.push({ debit: convTo.id, credit: to.id, amount: received, currency: to.currency });
  }
  if (income) entries.push({ debit: from.id, credit: income.id, amount: intent.fee, currency: from.currency });
  return { entries, received };
}

/** Решение специалиста по мониторингу по задержанному переводу. */
export function reviewHeldTransfer(officerId, caseId, decision) {
  return fraudService.review(officerId, caseId, decision, executeIntentIn);
}
