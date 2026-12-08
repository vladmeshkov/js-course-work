import { withTransaction, withSavepoint } from '../../db/pool.js';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import { addMonths, addDays } from '../../shared/dates.js';
import { currentBankDate } from '../../shared/bank-date.js';
import { percentOf } from '../../shared/money.js';
import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as paymentModel from './payment.model.js';
import { categoryIcons, POPULAR_PROVIDERS } from './catalog.content.js';
import { debitAccountError, ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify } from '../notifications/notification.service.js';
import { money } from '../../shared/money.js';
import * as ledgerService from '../ledger/ledger.service.js';
import { idempotencyKey } from '../../shared/validate.js';
import { clientOf, requireVerified } from '../clients/client.service.js';
import { paged } from '../../shared/paging.js';

/*
 * Оплата услуг по каталогу (по образцу ЕРИП): категория -> город -> поставщик -> реквизит и сумма.
 * Деньги зачисляются на внутренний счёт поставщика, комиссия (если есть) идёт в доход банка.
 * Шаблоны хранят поставщика, реквизит и счёт; автоплатёж выполняется по шаблону при закрытии операционного дня.
 */

const verifiedClient = (userId) => requireVerified(userId, 'Платежи доступны после проверки анкеты сотрудником банка');

const withIcon = (row, name) => ({ ...row, icon: categoryIcons(name).icon });

/** Каталог платежей: категории и получатели со значком категории. */
export const catalog = {
  categories: async () => (await paymentModel.categories()).map((c) => withIcon(c, c.name)),
  async category(id) {
    const c = await paymentModel.category(id);
    if (!c) throw new NotFoundError();
    return withIcon(c, c.name);
  },
  cities: paymentModel.cities,
  providers: async (filters) => (await paymentModel.providers(filters)).map((p) => withIcon(p, p.category_name)),
  async provider(id) {
    const p = await paymentModel.provider(id);
    if (!p) throw new NotFoundError();
    return withIcon(p, p.category_name);
  },
  /** Популярные получатели в порядке списка POPULAR_PROVIDERS. */
  async popular() {
    const all = await paymentModel.providers({});
    return POPULAR_PROVIDERS.map((name) => all.find((p) => p.name === name))
      .filter(Boolean)
      .map((p) => withIcon(p, p.category_name));
  }
};

/** Проверяет реквизит по маске поставщика. Возвращает текст ошибки или null. */
function checkRequisite(provider, requisite) {
  return new RegExp(provider.requisite_regex).test(requisite)
    ? null
    : `${provider.requisite_label}: ${provider.requisite_hint || 'неверный формат'}`;
}

/**
 * Проводит платёж внутри транзакции db. Используется и для ручной оплаты, и для автоплатежей.
 */
async function executePayment(
  db,
  { client, userId, providerId, fromAccountId, amount, requisite, source = 'manual', requestKey }
) {
  const provider = await paymentModel.provider(providerId, db);
  if (!provider) throw new ValidationError({ providerId: 'Поставщик не найден' });
  const errors = {};
  const req = String(requisite ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s/g, '');
  const reqError = checkRequisite(provider, req);
  if (reqError) errors.requisite = reqError;
  if (!Number.isSafeInteger(amount) || amount < provider.min_amount || amount > provider.max_amount) {
    errors.amount = `Сумма от ${provider.min_amount / 100} до ${provider.max_amount / 100} BYN`;
  }
  const from = await accountModel.findById(fromAccountId, db);
  const fromError = debitAccountError(from, client.id, { currency: 'BYN' });
  if (fromError) errors.fromAccountId = fromError;
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const fee = percentOf(amount, Number(provider.fee_percent));
  const providerAccount = await ensureInternalAccount(db, `provider_${provider.id}`, 'BYN');
  const entries = [{ debit: from.id, credit: providerAccount.id, amount, currency: 'BYN' }];
  if (fee > 0)
    entries.push({
      debit: from.id,
      credit: (await ensureInternalAccount(db, 'income', 'BYN')).id,
      amount: fee,
      currency: 'BYN'
    });
  const { documentId, duplicate } = await ledgerService.post(
    {
      type: 'payment',
      description: `Оплата: ${provider.name}, ${provider.requisite_label.toLowerCase()} ${req}`,
      initiatedBy: userId,
      idempotencyKey: requestKey,
      entries
    },
    db
  );
  // повтор той же отправки формы: платёж уже проведён, возвращается он же
  if (duplicate) return { ...(await paymentModel.findByDocument(db, documentId)), duplicate: true };
  const payment = await paymentModel.insertPayment(db, {
    clientId: client.id,
    providerId: provider.id,
    fromAccountId: from.id,
    amount,
    fee,
    requisite: req,
    documentId,
    source
  });
  if (source === 'autopay')
    await notify(
      userId,
      {
        type: 'payment',
        title: 'Выполнен автоплатёж',
        body: `${provider.name}: ${money(amount)}`,
        link: `/payments/${payment.id}/receipt`
      },
      db
    );
  await auditService.log(
    {
      userId,
      action: 'payment.done',
      entity: 'payment',
      entityId: payment.id,
      details: { provider: provider.name, amount, source }
    },
    db
  );
  return payment;
}

/** Ручная оплата услуги. Если указано имя шаблона, платёж сохраняется как шаблон. */
export async function pay(userId, input) {
  const client = await verifiedClient(userId);
  const requestKey = idempotencyKey('payment', userId, input.key);
  return withTransaction(async (db) => {
    const payment = await executePayment(db, { client, userId, ...input, requestKey });
    if (!payment.duplicate && input.templateName?.trim()) {
      await paymentModel.insertTemplate(db, {
        clientId: client.id,
        providerId: payment.provider_id,
        fromAccountId: payment.from_account_id,
        name: input.templateName.trim().slice(0, 60),
        requisite: payment.requisite,
        amount: input.saveAmount ? payment.amount : null
      });
    }
    return payment;
  });
}

/** Платежей (квитанций) на одной странице списка. */
const RECEIPTS_PAGE = 10;

/** Шаблоны, автоплатежи и страница платежей с квитанциями. */
export async function overview(userId, page = 1) {
  const client = await clientModel.findByUserId(userId);
  const empty = { rows: [], total: 0, page: 1, pages: 1, pageSize: RECEIPTS_PAGE };
  if (!client) return { templates: [], autopayments: [], recent: empty };
  return {
    templates: await paymentModel.templates(client.id),
    autopayments: await paymentModel.autopayments(client.id),
    recent: await paged(page, RECEIPTS_PAGE, (slice) => paymentModel.recent(client.id, slice))
  };
}

export async function historyFor(userId, providerId) {
  const client = await clientModel.findByUserId(userId);
  return client ? paymentModel.historyFor(client.id, providerId) : [];
}

export async function getReceipt(userId, id) {
  const client = await clientOf(userId);
  const receipt = await paymentModel.receipt(id, client.id);
  if (!receipt) throw new NotFoundError('Платёж не найден');
  return receipt;
}

export async function getTemplate(userId, id) {
  const client = await verifiedClient(userId);
  const template = await paymentModel.template(id, client.id);
  if (!template) throw new NotFoundError('Шаблон не найден');
  return template;
}

export async function removeTemplate(userId, id) {
  const client = await verifiedClient(userId);
  await paymentModel.deleteTemplate(client.id, id);
}

/**
 * Автоплатёж по шаблону: каждый месяц в выбранный день.
 * @param {{templateId:number, amount:number, day:number}} input
 */
export async function createAutopayment(userId, { templateId, amount, day }) {
  const client = await verifiedClient(userId);
  const template = await paymentModel.template(templateId, client.id);
  if (!template) throw new NotFoundError('Шаблон не найден');
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  if (!Number.isInteger(day) || day < 1 || day > 28) errors.day = 'День месяца от 1 до 28';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withTransaction(async (db) => {
    const today = await currentBankDate(db);
    // ближайшая дата: в этом месяце, если день ещё не прошёл, иначе в следующем
    const thisMonth = `${today.slice(0, 8)}${String(day).padStart(2, '0')}`;
    const nextDate = thisMonth > today ? thisMonth : addMonths(thisMonth, 1);
    const auto = await paymentModel.insertAutopayment(db, { clientId: client.id, templateId, amount, day, nextDate });
    await auditService.log({ userId, action: 'autopay.create', entity: 'autopayment', entityId: auto.id }, db);
    return auto;
  });
}

export async function cancelAutopayment(userId, id) {
  const client = await verifiedClient(userId);
  await paymentModel.cancelAutopayment(client.id, id);
}

const MAX_FAILS = 3;

/**
 * Плановая дата автоплатежа, к которому относится выполнение в день date: последнее число day_of_month не позже date.
 * Повтор после неудачи может перейти в следующий месяц (28.02 -> 01.03), но следующий платёж считается
 * от плановой даты (28.03), иначе мартовский платёж пропал бы.
 */
function plannedDate(date, day) {
  const sameMonth = `${date.slice(0, 8)}${String(day).padStart(2, '0')}`;
  return sameMonth <= date ? sameMonth : addMonths(sameMonth, -1);
}

/**
 * Выполнение автоплатежей при закрытии операционного дня. Неудачу (нет денег) повторяем на следующий день,
 * после трёх неудач подряд автоплатёж отключается.
 * @returns {Promise<{done:number, failed:number}>}
 */
export async function processAutopayments(db, date) {
  const stats = { done: 0, failed: 0 };
  for (const a of await paymentModel.dueAutopayments(db, date)) {
    const client = { id: a.client_id };
    const result = await withSavepoint(db, (tx) =>
      executePayment(tx, {
        client,
        userId: a.user_id,
        providerId: a.provider_id,
        fromAccountId: a.from_account_id,
        amount: a.amount,
        requisite: a.requisite,
        source: 'autopay'
      })
    );
    if (result.ok) {
      await paymentModel.saveAutopayment(db, a.id, {
        next_date: addMonths(plannedDate(date, a.day_of_month), 1),
        fail_count: 0,
        last_result: 'Выполнен'
      });
      stats.done += 1;
    } else {
      const fails = a.fail_count + 1;
      await paymentModel.saveAutopayment(db, a.id, {
        fail_count: fails,
        last_result: result.error.message,
        next_date: addDays(date, 1),
        active: fails < MAX_FAILS
      });
      await notify(
        a.user_id,
        {
          type: 'payment',
          title: 'Автоплатёж не выполнен',
          body: `${result.error.message}. Попробуем завтра, всего попыток: ${MAX_FAILS}.`,
          link: '/payments'
        },
        db
      );
      stats.failed += 1;
    }
  }
  return stats;
}
