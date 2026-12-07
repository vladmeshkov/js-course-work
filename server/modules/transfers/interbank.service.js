import { pool, withTransaction, withSavepoint } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { isValidIban } from '../../shared/iban.js';
import { idempotencyKey, text } from '../../shared/validate.js';
import { percentOf } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { notify, notifyAccountOwner, money } from '../notifications/notification.service.js';
import * as transferModel from './transfer.model.js';
import * as interbankModel from './interbank.model.js';
import * as holdModel from '../ledger/hold.model.js';
import { checkDailyLimit } from './transfer.service.js';
import * as fraudService from '../fraud/fraud.service.js';
import * as otpService from '../auth/otp.service.js';
import { requireVerified } from '../clients/client.service.js';

/*
 * Межбанковские переводы через клиринг.
 * 1. Клиент оформляет перевод и подтверждает его кодом: на счёте резервируется сумма с комиссией (холд).
 * 2. При закрытии операционного дня все платежи отправляются одним клиринговым пакетом: деньги списываются
 *    со счёта клиента на корреспондентский счёт банка. Если банк получателя не принимает платежи, перевод
 *    отклоняется, холд снимается.
 * 3. Входящий платёж из другого банка регистрирует операционист: Дт корсчёт, Кт счёт клиента.
 * В номере IBAN код банка стоит на позициях 5-8, по нему определяется банк получателя.
 */

export const bankCodeOf = (iban) => String(iban).replace(/\s/g, '').toUpperCase().slice(4, 8);

export const banks = () => interbankModel.listBanks();

const verifiedClient = (userId) => requireVerified(userId, 'Переводы доступны после проверки анкеты сотрудником банка');

/** Расчёт комиссии: процент от суммы, но не меньше минимальной. */
async function feeFor(amount, db = pool) {
  const percent = await settingsModel.getNumber('interbank.fee_percent', db);
  const min = await settingsModel.getNumber('interbank.min_fee', db);
  return Math.max(min, percentOf(amount, percent));
}

/**
 * Оформление перевода в другой банк. Возвращает заявку и код подтверждения.
 * @param {number} userId
 * @param {{fromAccountId:number, iban:string, name:string, amount:number, purpose?:string}} input
 */
export async function createTransfer(userId, input) {
  const client = await verifiedClient(userId);
  const errors = {};
  const iban = String(input.iban ?? '')
    .replace(/\s/g, '')
    .toUpperCase();
  let bank = null;
  if (!isValidIban(iban)) errors.iban = 'Неверный номер счёта: проверьте символы и контрольные цифры';
  else {
    bank = await interbankModel.findBank(bankCodeOf(iban));
    if (!bank)
      errors.iban = 'Банк получателя не найден. Для переводов внутри ТалерБанка используйте перевод клиенту банка';
  }
  const name = String(input.name ?? '').trim();
  if (name.length < 3) errors.name = 'Укажите получателя полностью';
  else if (name.length > 150) errors.name = 'Не длиннее 150 символов';
  const max = await settingsModel.getNumber('interbank.max_amount');
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) errors.amount = 'Введите сумму больше нуля';
  else if (input.amount > max) errors.amount = `Не больше ${max / 100} BYN за один перевод`;
  const from = await accountModel.findById(input.fromAccountId);
  if (
    !from ||
    from.owner_client_id !== client.id ||
    from.status !== 'open' ||
    from.currency !== 'BYN' ||
    !['current', 'savings'].includes(from.kind)
  ) {
    errors.fromAccountId =
      from?.owner_client_id === client.id && from.status === 'frozen'
        ? 'Счёт заблокирован банком: списания с него запрещены'
        : 'Выберите счёт в BYN';
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const fee = await feeFor(input.amount);
  const held = await accountModel.heldAmount(pool, from.id);
  if (from.balance - held - from.min_balance < input.amount + fee)
    throw new BusinessError('Недостаточно средств с учётом комиссии', 'insufficient_funds');
  await checkDailyLimit(userId, input.amount);

  // риск оценивается сразу, решение (задержка на проверку) применяется после подтверждения кодом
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
    purpose: String(input.purpose ?? '')
      .trim()
      .slice(0, 140),
    risk
  });
  const otpCode = await otpService.issue(userId, `interbank:${transfer.id}`);
  return { transfer, otpCode, bank };
}

export const findForUser = (userId, id) => interbankModel.findForUser(userId, id);

/** Перевод клиента; чужой перевод не отличается от несуществующего (404). */
export async function getForUser(userId, id) {
  const transfer = await findForUser(userId, id);
  if (!transfer) throw new NotFoundError('Перевод не найден');
  return transfer;
}

/** Подтверждение кодом: деньги резервируются, платёж встаёт в очередь клиринга. */
export async function confirm(userId, id, code) {
  const transfer = await findForUser(userId, id);
  if (!transfer) throw new NotFoundError('Перевод не найден');
  if (transfer.status !== 'pending_otp') throw new BusinessError('Перевод уже обработан');
  if (new Date(transfer.expires_at) < new Date())
    throw new BusinessError('Время подтверждения истекло. Оформите перевод заново');
  await otpService.verify(userId, `interbank:${id}`, code);
  return withTransaction(async (db) => {
    const locked = await interbankModel.lock(db, id);
    if (locked.status !== 'pending_otp') throw new BusinessError('Перевод уже обработан');
    // суточный лимит общий с переводами клиентам банка, проверяется под блокировкой пользователя
    await transferModel.lockUser(db, userId);
    await checkDailyLimit(userId, locked.amount, db);
    const account = (await accountModel.lockAll(db, [locked.account_id])).get(locked.account_id);
    if (account.status !== 'open') throw new BusinessError('Счёт заблокирован: списание запрещено');
    const held = await accountModel.heldAmount(db, account.id);
    if (account.balance - held - account.min_balance < locked.amount + locked.fee)
      throw new BusinessError('Недостаточно средств с учётом комиссии', 'insufficient_funds');
    const holdId = await holdModel.create(db, { accountId: account.id, amount: locked.amount + locked.fee });
    const risk = {
      score: locked.risk_score,
      reasons: locked.risk_reasons,
      decision: locked.risk_decision,
      special: locked.risk_special
    };
    if (risk.decision === 'review') {
      // подозрительный платёж: деньги зарезервированы, решение принимает специалист по мониторингу
      await interbankModel.setStatus(db, id, 'review', holdId);
      await fraudService.recordInterbankCase(db, locked, risk);
      await notify(
        userId,
        {
          type: 'transfer',
          title: 'Перевод на проверке',
          body: `Перевод ${money(locked.amount)} получателю ${locked.counterparty_name} задержан для проверки. Деньги на счёте зарезервированы.`,
          link: '/transfers/interbank'
        },
        db
      );
      await auditService.log(
        { userId, action: 'interbank.held', entity: 'interbank', entityId: id, details: { score: risk.score } },
        db
      );
      return { ...locked, status: 'review', hold_id: holdId };
    }
    if (risk.special) await fraudService.recordInterbankCase(db, locked, risk);
    await interbankModel.setStatus(db, id, 'queued', holdId);
    await notify(
      userId,
      {
        type: 'transfer',
        title: 'Перевод в другой банк принят',
        body: `${money(locked.amount)} получателю ${locked.counterparty_name}. Отправится при закрытии операционного дня.`,
        link: '/transfers/interbank'
      },
      db
    );
    await auditService.log(
      { userId, action: 'interbank.queued', entity: 'interbank', entityId: id, details: { amount: locked.amount } },
      db
    );
    return { ...locked, status: 'queued', hold_id: holdId };
  });
}

/** Отмена: пока платёж не ушёл в клиринг, его можно отозвать. */
export async function cancel(userId, id) {
  return withTransaction(async (db) => {
    const t = await interbankModel.lock(db, id, userId);
    if (!t) throw new NotFoundError('Перевод не найден');
    if (!['pending_otp', 'queued'].includes(t.status)) throw new BusinessError('Этот перевод уже нельзя отменить');
    if (t.hold_id) await holdModel.close(db, t.hold_id, 'released');
    await interbankModel.setStatus(db, id, 'cancelled');
    await auditService.log({ userId, action: 'interbank.cancel', entity: 'interbank', entityId: id }, db);
  });
}

/**
 * Клиринг: отправка очереди одним пакетом при закрытии операционного дня.
 * @param {{query: Function}} db
 * @param {string} date банковская дата пакета
 * @returns {Promise<{sent:number, rejected:number, total:number}>}
 */
export async function processClearing(db, date) {
  const queued = await interbankModel.lockQueued(db);
  if (!queued.length) return { sent: 0, rejected: 0, total: 0 };
  const batch = await interbankModel.ensureBatch(db, date);
  const correspondent = await ensureInternalAccount(db, 'correspondent', 'BYN');
  const income = await ensureInternalAccount(db, 'income', 'BYN');
  const stats = { sent: 0, rejected: 0, total: 0 };

  for (const t of queued) {
    const bank = await interbankModel.findBank(t.bank_code, db);
    // каждый платёж в своей точке сохранения: если списание невозможно (например, счёт заблокирован после
    // подтверждения), отклоняется только этот платёж, остальной пакет и закрытие дня продолжаются
    const result = !bank.active
      ? { ok: false, error: new BusinessError(`${bank.name} не принимает платежи`) }
      : await withSavepoint(db, async () => {
          await holdModel.close(db, t.hold_id, 'captured');
          const entries = [{ debit: t.account_id, credit: correspondent.id, amount: t.amount, currency: 'BYN' }];
          if (t.fee > 0) entries.push({ debit: t.account_id, credit: income.id, amount: t.fee, currency: 'BYN' });
          const { documentId } = await ledgerService.post(
            {
              type: 'interbank_out',
              description: `Перевод в другой банк (${bank.name}): ${t.counterparty_name}${t.purpose ? '. ' + t.purpose : ''}`,
              initiatedBy: t.user_id,
              entries
            },
            db
          );
          await holdModel.attachDocument(db, t.hold_id, documentId);
          await interbankModel.markSent(db, t.id, { documentId, batchId: batch.id, date });
        });
    if (result.ok) {
      await notify(
        t.user_id,
        {
          type: 'transfer',
          title: 'Перевод в другой банк отправлен',
          body: `${money(t.amount)} получателю ${t.counterparty_name}, ${bank.name}. Комиссия ${money(t.fee)}.`,
          link: '/transfers/interbank'
        },
        db
      );
      stats.sent += 1;
      stats.total += t.amount;
    } else {
      const reason = bank.active
        ? `Платёж не отправлен: ${result.error.message}`
        : 'Банк получателя не принимает платежи';
      await holdModel.close(db, t.hold_id, 'released');
      await interbankModel.markRejected(db, t.id, reason, batch.id);
      await notify(
        t.user_id,
        {
          type: 'transfer',
          title: 'Перевод в другой банк отклонён',
          body: `${reason}. Деньги разблокированы на вашем счёте.`,
          link: '/transfers/interbank'
        },
        db
      );
      stats.rejected += 1;
    }
  }
  await interbankModel.updateBatch(db, batch.id, stats);
  return stats;
}

/**
 * Входящий платёж из другого банка, его регистрирует операционист.
 * @param {number} operatorId
 * @param {{iban:string, bankCode:string, name:string, amount:number, purpose?:string, key?:string}} p iban: счёт клиента
 *   ТалерБанка, key: ключ повтора формы
 */
export async function registerIncoming(operatorId, { iban, bankCode, name, amount, purpose, key }) {
  const requestKey = idempotencyKey('incoming', operatorId, key);
  const errors = {};
  const clean = String(iban ?? '')
    .replace(/\s/g, '')
    .toUpperCase();
  const account = isValidIban(clean) ? await accountModel.findByIban(clean) : null;
  if (
    !account ||
    !['current', 'savings'].includes(account.kind) ||
    account.currency !== 'BYN' ||
    account.status === 'closed'
  )
    errors.iban = 'Счёт клиента в BYN не найден';
  const bank = await interbankModel.findBank(bankCode);
  if (!bank) errors.bankCode = 'Выберите банк отправителя';
  const sender = text(name).trim();
  if (sender.length < 3) errors.name = 'Укажите отправителя';
  else if (sender.length > 150) errors.name = 'Не длиннее 150 символов';
  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withTransaction(async (db) => {
    const correspondent = await ensureInternalAccount(db, 'correspondent', 'BYN');
    const { documentId, duplicate } = await ledgerService.post(
      {
        type: 'interbank_in',
        description: `Поступление из другого банка (${bank.name}): ${sender}${purpose ? '. ' + String(purpose).trim() : ''}`,
        initiatedBy: operatorId,
        idempotencyKey: requestKey,
        entries: [{ debit: correspondent.id, credit: account.id, amount, currency: 'BYN' }]
      },
      db
    );
    if (duplicate) return { id: await interbankModel.findIdByDocument(db, documentId), duplicate: true };
    const transferId = await interbankModel.insertIncoming(db, {
      operatorId,
      accountId: account.id,
      bankCode: bank.code,
      name: sender,
      iban: `BY00${bank.code}0000000000000000000000`.slice(0, 28),
      amount,
      purpose: String(purpose ?? '')
        .trim()
        .slice(0, 140),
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

export async function clearingOverview() {
  const [batches, queue, banks] = await Promise.all([
    interbankModel.listBatches(),
    interbankModel.listQueue(),
    interbankModel.listBanks()
  ]);
  return { batches, queue, banks };
}
