// Переводы в другие банки. Деньги уходят не сразу, а пакетом при закрытии операционного дня (клиринг):
//
//   1. Клиент оформляет перевод и подтверждает его кодом. Сумма с комиссией резервируется на счёте (холд),
//      платёж встаёт в очередь.
//   2. При закрытии дня вся очередь уходит одним пакетом - деньги списываются со счёта клиента на корсчёт банка.
//      Если банк получателя сейчас не принимает платежи, перевод отклоняется, а резерв снимается.
//   3. Входящий платёж из другого банка вносит операционист - Дт корсчёт, Кт счёт клиента.
//
// Банк получателя узнаём по IBAN - его код стоит в номере на позициях 5-8.

import { pool, withTransaction, withSavepoint } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { cleanIban, isValidIban } from '../../shared/iban.js';
import { idempotencyKey, text } from '../../shared/validate.js';
import { percentOf, money } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { debitAccountError, ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { notify, notifyAccountOwner } from '../notifications/notification.service.js';
import * as transferModel from './transfer.model.js';
import * as interbankModel from './interbank.model.js';
import * as holdModel from '../ledger/hold.model.js';
import { checkDailyLimit } from './transfer.service.js';
import * as fraudService from '../fraud/fraud.service.js';
import * as otpService from '../auth/otp.service.js';
import { requireVerified } from '../clients/client.service.js';

/** код банка - 4 символа после контрольных цифр IBAN */
export const bankCodeOf = (iban) => cleanIban(iban).slice(4, 8);

export const banks = () => interbankModel.listBanks();

const verifiedClient = (userId) => requireVerified(userId, 'Переводы доступны после проверки анкеты сотрудником банка');

/** код подтверждения привязан к конкретному переводу */
const otpPurpose = (id) => `interbank:${id}`;

// Все уведомления про межбанк ведут на одну страницу.
const notifyClient = (userId, title, body, db) =>
  notify(userId, { type: 'transfer', title, body, link: '/transfers/interbank' }, db);

/** Комиссия - процент от суммы, но не меньше минимальной. */
async function feeFor(amount, db = pool) {
  const percent = await settingsModel.getNumber('interbank.fee_percent', db);
  const min = await settingsModel.getNumber('interbank.min_fee', db);
  return Math.max(min, percentOf(amount, percent));
}

/** Хватает ли на счёте денег на сумму с комиссией, если не считать уже зарезервированное. */
function ensureEnough(account, held, total) {
  if (account.balance - held - account.min_balance < total)
    throw new BusinessError('Недостаточно средств с учётом комиссии', 'insufficient_funds');
}

/** Имя отправителя или получателя - от 3 до 150 символов. Возвращает текст ошибки или null. */
function nameError(name, emptyText) {
  if (name.length < 3) return emptyText;
  if (name.length > 150) return 'Не длиннее 150 символов';
  return null;
}

/** назначение и имя получателя обрезаем до размера поля */
const shortText = (value) =>
  String(value ?? '')
    .trim()
    .slice(0, 140);

/**
 * Оформляет перевод в другой банк. Возвращает перевод и код подтверждения.
 * @param {number} userId
 * @param {{fromAccountId:number, iban:string, name:string, amount:number, purpose?:string}} input
 */
export async function createTransfer(userId, input) {
  const client = await verifiedClient(userId);
  const { iban, bank, name, from } = await checkForm(client, input);

  const fee = await feeFor(input.amount);
  ensureEnough(from, await accountModel.heldAmount(pool, from.id), input.amount + fee);
  await checkDailyLimit(userId, input.amount);

  // Риск оцениваем сразу, а решение (задержать на проверку) применяем уже после подтверждения кодом.
  const risk = await fraudService.evaluateInterbank({
    userId,
    clientId: client.id,
    counterpartyIban: iban,
    amountByn: input.amount
  });
  const transfer = await interbankModel.insertOutgoing(pool, {
    userId,
    accountId: from.id,
    bankCode: bank.code,
    name,
    iban,
    amount: input.amount,
    fee,
    purpose: shortText(input.purpose),
    risk
  });
  const otpCode = await otpService.issue(userId, otpPurpose(transfer.id));
  return { transfer, otpCode, bank };
}

/** Проверяет форму перевода целиком и возвращает разобранные данные. */
async function checkForm(client, input) {
  const errors = {};

  const iban = cleanIban(input.iban);
  let bank = null;
  if (!isValidIban(iban)) {
    errors.iban = 'Неверный номер счёта: проверьте символы и контрольные цифры';
  } else {
    bank = await interbankModel.findBank(bankCodeOf(iban));
    if (!bank)
      errors.iban = 'Банк получателя не найден. Для переводов внутри ТалерБанка используйте перевод клиенту банка';
  }

  const name = String(input.name ?? '').trim();
  const badName = nameError(name, 'Укажите получателя полностью');
  if (badName) errors.name = badName;

  const max = await settingsModel.getNumber('interbank.max_amount');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) errors.amount = 'Введите сумму больше нуля';
  else if (input.amount > max) errors.amount = `Не больше ${max / 100} BYN за один перевод`;

  const from = await accountModel.findById(input.fromAccountId);
  const fromError = debitAccountError(from, client.id, { currency: 'BYN' });
  if (fromError) errors.fromAccountId = fromError;

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { iban, bank, name, from };
}

export const findForUser = (userId, id) => interbankModel.findForUser(userId, id);

/** Перевод клиента. Чужой перевод выглядит так же, как несуществующий (404). */
export async function getForUser(userId, id) {
  const transfer = await findForUser(userId, id);
  if (!transfer) throw new NotFoundError('Перевод не найден');
  return transfer;
}

/** Сколько ещё живёт код подтверждения и сколько попыток осталось. */
export const codeStatus = (userId, id) => otpService.codeStatus(userId, otpPurpose(id));

/** Клиент ввёл код - резервируем деньги и ставим платёж в очередь клиринга (или на проверку). */
export async function confirm(userId, id, code) {
  const transfer = await getForUser(userId, id);
  if (transfer.status !== 'pending_otp') throw new BusinessError('Перевод уже обработан');
  if (new Date(transfer.expires_at) < new Date())
    throw new BusinessError('Время подтверждения истекло. Оформите перевод заново');
  await otpService.verify(userId, otpPurpose(id), code);

  return withTransaction(async (db) => {
    const locked = await interbankModel.lock(db, id);
    if (locked.status !== 'pending_otp') throw new BusinessError('Перевод уже обработан');

    // Лимит общий с переводами внутри банка. Проверяем под блокировкой пользователя,
    // чтобы два параллельных подтверждения не прошли его вместе.
    await transferModel.lockUser(db, userId);
    await checkDailyLimit(userId, locked.amount, db);

    const account = (await accountModel.lockAll(db, [locked.account_id])).get(locked.account_id);
    if (account.status !== 'open') throw new BusinessError('Счёт заблокирован: списание запрещено');
    ensureEnough(account, await accountModel.heldAmount(db, account.id), locked.amount + locked.fee);
    const holdId = await holdModel.create(db, { accountId: account.id, amount: locked.amount + locked.fee });

    const risk = {
      score: locked.risk_score,
      reasons: locked.risk_reasons,
      decision: locked.risk_decision,
      special: locked.risk_special
    };
    return risk.decision === 'review'
      ? sendToReview(db, userId, locked, risk, holdId)
      : putInQueue(db, userId, locked, risk, holdId);
  });
}

/** Подозрительный платёж ждёт решения специалиста по мониторингу, деньги уже зарезервированы. */
async function sendToReview(db, userId, transfer, risk, holdId) {
  await interbankModel.setStatus(db, transfer.id, 'review', holdId);
  await fraudService.recordInterbankCase(db, transfer, risk);
  await notifyClient(
    userId,
    'Перевод на проверке',
    `Перевод ${money(transfer.amount)} получателю ${transfer.counterparty_name} задержан для проверки. Деньги на счёте зарезервированы.`,
    db
  );
  await auditService.log(
    { userId, action: 'interbank.held', entity: 'interbank', entityId: transfer.id, details: { score: risk.score } },
    db
  );
  return { ...transfer, status: 'review', hold_id: holdId };
}

/** Обычный платёж встаёт в очередь и уйдёт при закрытии дня. */
async function putInQueue(db, userId, transfer, risk, holdId) {
  // Особый контроль не задерживает платёж, но оставляет запись для специалиста.
  if (risk.special) await fraudService.recordInterbankCase(db, transfer, risk);
  await interbankModel.setStatus(db, transfer.id, 'queued', holdId);
  await notifyClient(
    userId,
    'Перевод в другой банк принят',
    `${money(transfer.amount)} получателю ${transfer.counterparty_name}. Отправится при закрытии операционного дня.`,
    db
  );
  await auditService.log(
    {
      userId,
      action: 'interbank.queued',
      entity: 'interbank',
      entityId: transfer.id,
      details: { amount: transfer.amount }
    },
    db
  );
  return { ...transfer, status: 'queued', hold_id: holdId };
}

/** Пока платёж не ушёл в клиринг, клиент может его отозвать. */
export async function cancel(userId, id) {
  return withTransaction(async (db) => {
    const transfer = await interbankModel.lock(db, id, userId);
    if (!transfer) throw new NotFoundError('Перевод не найден');
    if (!['pending_otp', 'queued'].includes(transfer.status))
      throw new BusinessError('Этот перевод уже нельзя отменить');
    if (transfer.hold_id) await holdModel.close(db, transfer.hold_id, 'released');
    await interbankModel.setStatus(db, id, 'cancelled');
    await auditService.log({ userId, action: 'interbank.cancel', entity: 'interbank', entityId: id }, db);
  });
}

/**
 * Клиринг - при закрытии дня вся очередь уходит одним пакетом.
 * @param {{query: Function}} db
 * @param {string} date банковская дата пакета
 * @returns {Promise<{sent:number, rejected:number, total:number}>}
 */
export async function processClearing(db, date) {
  const queued = await interbankModel.lockQueued(db);
  if (!queued.length) return { sent: 0, rejected: 0, total: 0 };

  const batch = await interbankModel.ensureBatch(db, date);
  const accounts = {
    correspondent: await ensureInternalAccount(db, 'correspondent', 'BYN'),
    income: await ensureInternalAccount(db, 'income', 'BYN')
  };
  const stats = { sent: 0, rejected: 0, total: 0 };

  for (const transfer of queued) {
    const bank = await interbankModel.findBank(transfer.bank_code, db);
    // Каждый платёж в своей точке сохранения. Если один не списался (например, счёт успели заблокировать),
    // отклоняем только его, а остальной пакет и закрытие дня идут дальше.
    const result = bank.active
      ? await withSavepoint(db, () => sendOne(db, transfer, bank, batch, date, accounts))
      : { ok: false, error: new BusinessError(`${bank.name} не принимает платежи`) };

    if (result.ok) {
      await notifyClient(
        transfer.user_id,
        'Перевод в другой банк отправлен',
        `${money(transfer.amount)} получателю ${transfer.counterparty_name}, ${bank.name}. Комиссия ${money(transfer.fee)}.`,
        db
      );
      stats.sent += 1;
      stats.total += transfer.amount;
    } else {
      const reason = bank.active
        ? `Платёж не отправлен: ${result.error.message}`
        : 'Банк получателя не принимает платежи';
      await holdModel.close(db, transfer.hold_id, 'released');
      await interbankModel.markRejected(db, transfer.id, reason, batch.id);
      await notifyClient(
        transfer.user_id,
        'Перевод в другой банк отклонён',
        `${reason}. Деньги разблокированы на вашем счёте.`,
        db
      );
      stats.rejected += 1;
    }
  }

  await interbankModel.updateBatch(db, batch.id, stats);
  return stats;
}

/** Списывает один платёж пакета - резерв превращается в настоящее списание на корсчёт (и комиссию в доход). */
async function sendOne(db, transfer, bank, batch, date, { correspondent, income }) {
  await holdModel.close(db, transfer.hold_id, 'captured');
  const entries = [{ debit: transfer.account_id, credit: correspondent.id, amount: transfer.amount, currency: 'BYN' }];
  if (transfer.fee > 0)
    entries.push({ debit: transfer.account_id, credit: income.id, amount: transfer.fee, currency: 'BYN' });

  const purpose = transfer.purpose ? '. ' + transfer.purpose : '';
  const { documentId } = await ledgerService.post(
    {
      type: 'interbank_out',
      description: `Перевод в другой банк (${bank.name}): ${transfer.counterparty_name}${purpose}`,
      initiatedBy: transfer.user_id,
      entries
    },
    db
  );
  await holdModel.attachDocument(db, transfer.hold_id, documentId);
  await interbankModel.markSent(db, transfer.id, { documentId, batchId: batch.id, date });
}

/**
 * Входящий платёж из другого банка. Его вносит операционист.
 * @param {number} operatorId
 * @param {{iban:string, bankCode:string, name:string, amount:number, purpose?:string, key?:string}} p
 *   iban - счёт нашего клиента, key - ключ идемпотентности (защита от двойного нажатия)
 */
export async function registerIncoming(operatorId, { iban, bankCode, name, amount, purpose, key }) {
  const requestKey = idempotencyKey('incoming', operatorId, key);
  const errors = {};

  const clean = cleanIban(iban);
  const account = isValidIban(clean) ? await accountModel.findByIban(clean) : null;
  const canReceive =
    account &&
    ['current', 'savings'].includes(account.kind) &&
    account.currency === 'BYN' &&
    account.status !== 'closed';
  if (!canReceive) errors.iban = 'Счёт клиента в BYN не найден';

  const bank = await interbankModel.findBank(bankCode);
  if (!bank) errors.bankCode = 'Выберите банк отправителя';

  const sender = text(name).trim();
  const badName = nameError(sender, 'Укажите отправителя');
  if (badName) errors.name = badName;

  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  if (Object.keys(errors).length) throw new ValidationError(errors);

  return withTransaction(async (db) => {
    const correspondent = await ensureInternalAccount(db, 'correspondent', 'BYN');
    const note = purpose ? '. ' + String(purpose).trim() : '';
    const { documentId, duplicate } = await ledgerService.post(
      {
        type: 'interbank_in',
        description: `Поступление из другого банка (${bank.name}): ${sender}${note}`,
        initiatedBy: operatorId,
        idempotencyKey: requestKey,
        entries: [{ debit: correspondent.id, credit: account.id, amount, currency: 'BYN' }]
      },
      db
    );
    // Операционист нажал «Зачислить» второй раз - деньги уже пришли, просто вернём ту же запись.
    if (duplicate) return { id: await interbankModel.findIdByDocument(db, documentId), duplicate: true };

    const transferId = await interbankModel.insertIncoming(db, {
      operatorId,
      accountId: account.id,
      bankCode: bank.code,
      name: sender,
      // Настоящего счёта отправителя мы не знаем, храним условный номер с кодом его банка.
      iban: `BY00${bank.code}0000000000000000000000`.slice(0, 28),
      amount,
      purpose: shortText(purpose),
      documentId
    });
    await notifyAccountOwner(
      account.id,
      {
        type: 'transfer',
        title: 'Поступил перевод из другого банка',
        body: `${money(amount)} от ${sender}, ${bank.name}`,
        link: `/accounts/${account.id}`
      },
      db
    );
    await auditService.log(
      {
        userId: operatorId,
        action: 'interbank.incoming',
        entity: 'interbank',
        entityId: transferId,
        details: { amount }
      },
      db
    );
    return { id: transferId };
  });
}

export const listForUser = (userId) => interbankModel.listForUser(userId);

/** Всё для страницы клиринга у администратора - пакеты, очередь и список банков. */
export async function clearingOverview() {
  const [batches, queue, banks] = await Promise.all([
    interbankModel.listBatches(),
    interbankModel.listQueue(),
    interbankModel.listBanks()
  ]);
  return { batches, queue, banks };
}
