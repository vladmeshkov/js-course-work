import { decimalComma } from '../../shared/money.js';
import { withTransaction } from '../../db/pool.js';
import { config } from '../../config/index.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { buildIban } from '../../shared/iban.js';
import { buildSchedule, dueDatesFrom } from './schedule.js';
import { scoreApplication } from './scoring-card.js';
import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { BALANCE_CODES } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify, money } from '../notifications/notification.service.js';
import * as scoringService from './scoring.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import * as otpService from '../auth/otp.service.js';
import { requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import { quoteFull } from './loan-repayment.service.js';

/*
 * Кредит. Жизненный цикл:
 *   заявка -> скоринг -> (одобрена | ручное рассмотрение | отказ) -> подписание договора кодом -> выдача ->
 *   обслуживание по графику при закрытии операционного дня -> погашение (плановое, частичное, полное).
 *
 * Учёт: ссудный счёт клиента (вид «loan») показывает долг отрицательным остатком.
 * Выдача: Дт ссудный счёт, Кт текущий счёт клиента. Погашение долга: Дт текущий счёт, Кт ссудный.
 * Проценты и пеня: Дт текущий счёт, Кт доходы банка.
 */

const verifiedClient = (userId) => requireVerified(userId, 'Кредиты доступны после проверки анкеты сотрудником банка');

function ageOn(birthDate, date) {
  const b = String(birthDate).slice(0, 10);
  let age = Number(date.slice(0, 4)) - Number(b.slice(0, 4));
  if (date.slice(5) < b.slice(5)) age -= 1;
  return age;
}

/** График по параметрам заявки, для расчёта и показа. */
export async function previewSchedule({ productId, amount, termMonths, type }) {
  const product = await loanModel.findProduct(productId);
  if (!product) throw new ValidationError({ productId: 'Выберите кредит' });
  checkTerms(product, amount, termMonths, type);
  const date = await bankDate();
  const rows = buildSchedule({
    principal: amount,
    annualPercent: Number(product.rate_percent),
    type,
    dueDates: dueDatesFrom(date, termMonths)
  });
  return { product, rows, startDate: date };
}

function checkTerms(product, amount, termMonths, type) {
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount < product.min_amount || amount > product.max_amount) {
    errors.amount = `Сумма от ${product.min_amount / 100} до ${product.max_amount / 100} BYN`;
  }
  if (!Number.isInteger(termMonths) || termMonths < product.min_term || termMonths > product.max_term) {
    errors.termMonths = `Срок от ${product.min_term} до ${product.max_term} месяцев`;
  }
  if (!['annuity', 'differentiated'].includes(type)) errors.scheduleType = 'Выберите вид платежей';
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

async function limits() {
  return {
    maxDti: await settingsModel.getNumber('loan.max_dti_percent'),
    autoLimit: await settingsModel.getNumber('loan.auto_limit'),
    approve: await settingsModel.getNumber('loan.score_approve'),
    manual: await settingsModel.getNumber('loan.score_manual')
  };
}

/**
 * Подача заявки. Скоринг выполняется сразу: заявка получает статус «одобрена», «ручное рассмотрение» или «отказ».
 * @param {number} userId
 * @param {{productId:number, amount:number, termMonths:number, scheduleType:string, targetAccountId:number, income:number, obligations:number, experienceMonths:number, dependents:number}} input
 */
export async function apply(userId, input) {
  const client = await verifiedClient(userId);
  const product = await loanModel.findProduct(input.productId);
  if (!product) throw new ValidationError({ productId: 'Выберите кредит' });
  checkTerms(product, input.amount, input.termMonths, input.scheduleType);

  const errors = {};
  if (!Number.isSafeInteger(input.income) || input.income <= 0) errors.income = 'Укажите ежемесячный доход';
  if (!Number.isSafeInteger(input.obligations) || input.obligations < 0)
    errors.obligations = 'Укажите платежи по кредитам или 0';
  if (!Number.isInteger(input.experienceMonths) || input.experienceMonths < 0)
    errors.experienceMonths = 'Укажите стаж в месяцах';
  if (!Number.isInteger(input.dependents) || input.dependents < 0) errors.dependents = 'Укажите число иждивенцев';
  const target = await accountModel.findById(input.targetAccountId);
  if (
    !target ||
    target.owner_client_id !== client.id ||
    target.status !== 'open' ||
    target.currency !== 'BYN' ||
    !['current', 'savings'].includes(target.kind)
  ) {
    errors.targetAccountId = 'Выберите счёт в BYN для зачисления кредита';
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const today = await bankDate();
  const rate = Number(product.rate_percent);
  const first = buildSchedule({
    principal: input.amount,
    annualPercent: rate,
    type: input.scheduleType,
    dueDates: dueDatesFrom(today, input.termMonths)
  })[0];
  // к платежам в других банках из анкеты добавляются платежи по кредитам этого банка: их клиент не указывает
  const obligations = input.obligations + (await loanModel.monthlyPaymentsInBank(client.id));
  const scoringInput = {
    age: ageOn(client.birth_date, today),
    income: input.income,
    obligations,
    newPayment: first.total,
    experienceMonths: input.experienceMonths,
    dependents: input.dependents,
    amount: input.amount,
    limits: await limits()
  };
  const card = scoreApplication(scoringInput);
  // регрессионная модель принимает решение, если она обучена и включена; иначе работает балльная карта
  const model =
    (await settingsModel.getNumber('loan.scoring_regression')) === 1 ? await scoringService.activeModel() : null;
  const result = model
    ? await scoringService.assess(model, { ...scoringInput, dti: card.dti }, scoringInput.limits)
    : card;
  const status = { approve: 'approved', manual: 'manual_review', reject: 'rejected' }[result.decision];
  const comment =
    result.decision === 'reject'
      ? result.dti > (await limits()).maxDti
        ? `Долговая нагрузка ${decimalComma(result.dti)} % выше допустимой (Инструкция Нацбанка № 149)`
        : model
          ? `Высокая вероятность дефолта по модели: ${decimalComma(result.pdPercent)} %`
          : 'Низкий скоринговый балл'
      : null;

  return withTransaction(async (db) => {
    const application = await loanModel.insertApplication(db, {
      clientId: client.id,
      productId: product.id,
      targetAccountId: target.id,
      amount: input.amount,
      termMonths: input.termMonths,
      scheduleType: input.scheduleType,
      rate,
      income: input.income,
      obligations,
      experienceMonths: input.experienceMonths,
      dependents: input.dependents,
      firstPayment: first.total,
      // при доходе в несколько рублей нагрузка уходит в тысячи процентов: столбец DECIMAL(6,2) ограничивает значение
      dti: Math.min(result.dti, 9999.99),
      score: result.score,
      notes: result.notes,
      status,
      comment,
      pdPercent: result.pdPercent ?? null,
      modelVersion: result.modelVersion ?? null
    });
    const texts = {
      approved: ['Кредит одобрен', 'Подпишите договор, чтобы получить деньги.'],
      manual_review: ['Заявка на рассмотрении', 'Её проверит кредитный специалист.'],
      rejected: ['Отказ по заявке на кредит', comment ?? '']
    }[status];
    await notify(
      userId,
      {
        type: 'loan',
        title: texts[0],
        body: `Заявка № ${application.id}, ${money(input.amount)}. ${texts[1]}`,
        link: `/loans/applications/${application.id}`
      },
      db
    );
    await auditService.log(
      {
        userId,
        action: 'loan.apply',
        entity: 'loan_application',
        entityId: application.id,
        details: { status, score: result.score }
      },
      db
    );
    return application;
  });
}

/** Решение кредитного специалиста по заявке на ручном рассмотрении. */
export function decide(officerId, applicationId, { approve, comment }) {
  return withTransaction(async (db) => {
    const application = await loanModel.lockApplication(db, applicationId);
    if (!application) throw new NotFoundError('Заявка не найдена');
    if (application.status !== 'manual_review') throw new BusinessError('Заявка уже рассмотрена');
    if (!approve && !String(comment ?? '').trim()) throw new ValidationError({ comment: 'Укажите причину отказа' });
    await loanModel.decideApplication(db, applicationId, {
      status: approve ? 'approved' : 'rejected',
      comment: String(comment ?? '').trim() || null,
      userId: officerId
    });
    await notify(
      await clientModel.userIdOf(application.client_id, db),
      {
        type: 'loan',
        title: approve ? 'Кредит одобрен' : 'Отказ по заявке на кредит',
        body: approve
          ? `Заявка № ${applicationId}. Подпишите договор, чтобы получить деньги.`
          : `Заявка № ${applicationId}. Причина: ${String(comment).trim()}`,
        link: `/loans/applications/${applicationId}`
      },
      db
    );
    await auditService.log(
      {
        userId: officerId,
        action: approve ? 'loan.approve' : 'loan.reject',
        entity: 'loan_application',
        entityId: applicationId
      },
      db
    );
  });
}

export const listProducts = () => loanModel.listProducts();
/** Кредит для формы заявки: выбранный (id) или первый из каталога. */
export async function productForForm(id) {
  const product = id ? await loanModel.findProduct(id) : (await listProducts())[0];
  if (!product) throw new NotFoundError('Кредит не найден');
  return product;
}
/** Очередь специалиста: заявки на ручном рассмотрении и последние принятые решения. */
export async function queue() {
  return { applications: await loanModel.listByStatus('manual_review'), decided: await loanModel.listDecided(30) };
}

/**
 * Заявка для рассмотрения: анкета, скоринг, кредитная история клиента в банке и пороги, по которым
 * интерфейс рисует шкалу риска и долговой нагрузки.
 */
export async function reviewApplication(id) {
  const application = await loanModel.findApplication(id);
  if (!application) throw new NotFoundError('Заявка не найдена');
  return {
    application,
    history: await loanModel.clientCreditHistory(application.client_id, application.id),
    limits: {
      pdApprove: await settingsModel.getNumber('loan.pd_approve'),
      pdManual: await settingsModel.getNumber('loan.pd_manual'),
      maxDti: await settingsModel.getNumber('loan.max_dti_percent')
    }
  };
}

export async function applicationForClient(userId, id) {
  const client = await clientModel.findByUserId(userId);
  const application = await loanModel.findApplication(id);
  if (!client || !application || application.client_id !== client.id) throw new NotFoundError('Заявка не найдена');
  return application;
}

/** Отправка кода для подписания договора. */
export async function requestSignCode(userId, applicationId) {
  const application = await applicationForClient(userId, applicationId);
  if (application.status !== 'approved') throw new BusinessError('Подписать можно только одобренную заявку');
  return otpService.issue(userId, `loan:${applicationId}`);
}

/** Подписание договора кодом и выдача кредита. */
export async function sign(userId, applicationId, code) {
  const application = await applicationForClient(userId, applicationId);
  if (application.status !== 'approved') throw new BusinessError('Подписать можно только одобренную заявку');
  await otpService.verify(userId, `loan:${applicationId}`, code);
  return withTransaction(async (db) => {
    const locked = await loanModel.lockApplication(db, applicationId);
    if (locked.status !== 'approved') throw new BusinessError('Заявка уже обработана');
    const today = await bankDate(db);
    const number = await accountModel.nextNumber(db);
    const account = await accountModel.insert(db, {
      iban: buildIban(config.bankCode, BALANCE_CODES.loan, number),
      ownerClientId: locked.client_id,
      balanceCode: BALANCE_CODES.loan,
      kind: 'loan',
      title: `Ссудный счёт, договор по заявке № ${locked.id}`,
      currency: 'BYN'
    });
    const loan = await loanModel.insertLoan(db, {
      applicationId: locked.id,
      clientId: locked.client_id,
      accountId: account.id,
      payoutAccountId: locked.target_account_id,
      amount: locked.amount,
      rate: locked.rate_percent,
      termMonths: locked.term_months,
      scheduleType: locked.schedule_type,
      openedDate: today
    });
    const rows = buildSchedule({
      principal: locked.amount,
      annualPercent: Number(locked.rate_percent),
      type: locked.schedule_type,
      dueDates: dueDatesFrom(today, locked.term_months)
    });
    await loanModel.insertInstallments(db, loan.id, rows);
    await ledgerService.post(
      {
        type: 'loan_issue',
        description: `Выдача кредита, договор № ${loan.id}`,
        initiatedBy: userId,
        entries: [{ debit: account.id, credit: locked.target_account_id, amount: locked.amount, currency: 'BYN' }]
      },
      db
    );
    await loanModel.setApplicationStatus(db, locked.id, 'signed');
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Кредит выдан',
        body: `${money(locked.amount)} зачислено на счёт. Первый платёж ${money(rows[0].total)} ${formatDate(rows[0].dueDate)}.`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.issue', entity: 'loan', entityId: loan.id, details: { amount: locked.amount } },
      db
    );
    return loan;
  });
}

export async function listForClient(userId) {
  const client = await clientModel.findByUserId(userId);
  if (!client) return { loans: [], applications: [] };
  return {
    loans: await loanModel.listLoansByClient(client.id),
    applications: await loanModel.listApplicationsByClient(client.id)
  };
}

/** Кредит с графиком и числом дней просрочки. */
export async function getLoan(userId, id) {
  const client = await clientModel.findByUserId(userId);
  const loan = client ? await loanModel.findLoanForClient(id, client.id) : null;
  if (!loan) throw new NotFoundError('Кредит не найден');
  const schedule = await loanModel.schedule(loan.id);
  const today = await bankDate();
  const overdue = schedule.filter((r) => r.status === 'overdue');
  const dpd = overdue.length ? daysBetween(String(overdue[0].due_date).slice(0, 10), today) : 0;
  const next = schedule.find((r) => r.status === 'planned' || r.status === 'overdue') ?? null;
  const quote = loan.status === 'active' ? quoteFull(loan, schedule, today) : null;
  return { loan, schedule, dpd, next, quote, today };
}
