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
import { idempotencyKey, text } from '../../shared/validate.js';
import { clientOf, requireVerified } from '../clients/client.service.js';
import { paged } from '../../shared/paging.js';

// Оплата услуг по каталогу, как в ЕРИП - категория -> город -> поставщик -> реквизит и сумма.
// Деньги уходят на внутренний счёт поставщика, комиссия (если она есть) - в доходы банка.
// Шаблон запоминает поставщика, реквизит и счёт. Автоплатёж - это шаблон, который банк сам оплачивает
// раз в месяц при закрытии операционного дня.

const verifiedClient = (userId) => requireVerified(userId, 'Платежи доступны после проверки анкеты сотрудником банка');

const withIcon = (row, name) => ({ ...row, icon: categoryIcons(name).icon });

/** Каталог платежей - категории и поставщики, у каждого значок своей категории. */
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

/** Подходит ли реквизит (лицевой счёт, телефон...) под формат поставщика. Возвращает текст ошибки или null. */
function checkRequisite(provider, requisite) {
  return new RegExp(provider.requisite_regex).test(requisite)
    ? null
    : `${provider.requisite_label}: ${provider.requisite_hint || 'неверный формат'}`;
}

/** Проверяет форму платежа целиком. Возвращает поставщика, очищенный реквизит и счёт списания. */
async function checkPaymentForm(db, client, { providerId, fromAccountId, amount, requisite }) {
  const provider = await paymentModel.provider(providerId, db);
  if (!provider) throw new ValidationError({ providerId: 'Поставщик не найден' });

  const errors = {};
  const cleanRequisite = String(requisite ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s/g, '');
  const requisiteError = checkRequisite(provider, cleanRequisite);
  if (requisiteError) errors.requisite = requisiteError;

  if (!Number.isSafeInteger(amount) || amount < provider.min_amount || amount > provider.max_amount) {
    errors.amount = `Сумма от ${provider.min_amount / 100} до ${provider.max_amount / 100} BYN`;
  }

  const from = await accountModel.findById(fromAccountId, db);
  const fromError = debitAccountError(from, client.id, { currency: 'BYN' });
  if (fromError) errors.fromAccountId = fromError;

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { provider, requisite: cleanRequisite, from };
}

/**
 * Проводит платёж в транзакции db. Через неё идут и обычная оплата, и автоплатежи.
 * requestKey защищает от двойной отправки формы - повтор вернёт уже проведённый платёж.
 */
async function executePayment(db, { client, userId, source = 'manual', requestKey, ...form }) {
  const { provider, requisite, from } = await checkPaymentForm(db, client, form);
  const { amount } = form;

  const fee = percentOf(amount, Number(provider.fee_percent));
  const providerAccount = await ensureInternalAccount(db, `provider_${provider.id}`, 'BYN');
  const entries = [{ debit: from.id, credit: providerAccount.id, amount, currency: 'BYN' }];
  if (fee > 0) {
    const income = await ensureInternalAccount(db, 'income', 'BYN');
    entries.push({ debit: from.id, credit: income.id, amount: fee, currency: 'BYN' });
  }

  const { documentId, duplicate } = await ledgerService.post(
    {
      type: 'payment',
      description: `Оплата: ${provider.name}, ${provider.requisite_label.toLowerCase()} ${requisite}`,
      initiatedBy: userId,
      idempotencyKey: requestKey,
      entries
    },
    db
  );
  if (duplicate) return { ...(await paymentModel.findByDocument(db, documentId)), duplicate: true };

  const payment = await paymentModel.insertPayment(db, {
    clientId: client.id,
    providerId: provider.id,
    fromAccountId: from.id,
    amount,
    fee,
    requisite,
    documentId,
    source
  });
  // Об обычной оплате клиент и так знает - он видит квитанцию. Про автоплатёж нужно сообщить.
  if (source === 'autopay') {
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
  }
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

/** Клиент оплачивает услугу. Если он отметил «Сохранить как шаблон», заодно сохраняем шаблон. */
export async function pay(userId, input) {
  const client = await verifiedClient(userId);
  const requestKey = idempotencyKey('payment', userId, input.key);
  return withTransaction(async (db) => {
    const payment = await executePayment(db, { client, userId, ...input, requestKey });
    if (!payment.duplicate && input.saveTemplate) {
      await paymentModel.insertTemplate(db, {
        clientId: client.id,
        providerId: payment.provider_id,
        fromAccountId: payment.from_account_id,
        name: (text(input.templateName).trim() || 'Мой платёж').slice(0, 60),
        requisite: payment.requisite,
        amount: input.saveAmount ? payment.amount : null
      });
    }
    return payment;
  });
}

/** Платежей (квитанций) на одной странице списка. */
const RECEIPTS_PAGE = 10;

/** Для страницы «Платежи» - шаблоны, автоплатежи и одна страница прошлых платежей с квитанциями. */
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

/** Прошлые платежи этому поставщику, чтобы подставить реквизит. */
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
 * Автоплатёж по шаблону - каждый месяц в выбранный день.
 * @param {{templateId:number, amount:number, day:number}} input
 */
export async function createAutopayment(userId, { templateId, amount, day }) {
  const client = await verifiedClient(userId);
  const template = await paymentModel.template(templateId, client.id);
  if (!template) throw new NotFoundError('Шаблон не найден');
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount <= 0) errors.amount = 'Введите сумму больше нуля';
  // Не позже 28-го - такое число есть в каждом месяце, включая февраль.
  if (!Number.isInteger(day) || day < 1 || day > 28) errors.day = 'День месяца от 1 до 28';
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return withTransaction(async (db) => {
    const today = await currentBankDate(db);
    // Первый платёж - в этом месяце, если выбранный день ещё впереди, иначе в следующем.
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

// После стольких неудач подряд автоплатёж выключается - нет смысла каждый день пытаться списать с пустого счёта.
const MAX_FAILS = 3;

/**
 * К какой плановой дате относится платёж, выполненный в date - ближайшее day-е число не позже date.
 * Пример - платёж на 28.02 не прошёл, повтор удался 01.03. Следующий должен быть 28.03, а не 01.04,
 * иначе мартовский платёж потерялся бы.
 */
function plannedDate(date, day) {
  const sameMonth = `${date.slice(0, 8)}${String(day).padStart(2, '0')}`;
  return sameMonth <= date ? sameMonth : addMonths(sameMonth, -1);
}

/**
 * Автоплатежи при закрытии дня. Не хватило денег - пробуем завтра снова, после трёх неудач подряд выключаем.
 * @returns {Promise<{done:number, failed:number}>}
 */
export async function processAutopayments(db, date) {
  const stats = { done: 0, failed: 0 };
  for (const a of await paymentModel.dueAutopayments(db, date)) {
    // Каждый платёж в своей точке сохранения - неудача одного не мешает остальным.
    const result = await withSavepoint(db, (tx) =>
      executePayment(tx, {
        client: { id: a.client_id },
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
