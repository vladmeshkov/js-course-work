import { decimalComma, money } from '../../shared/money.js';
import { withTransaction } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { buildSchedule, dueDatesFrom } from './schedule.js';
import { scoreApplication } from './scoring-card.js';
import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { openProductAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify } from '../notifications/notification.service.js';
import * as scoringService from './scoring.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import * as otpService from '../auth/otp.service.js';
import { clientOf, requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';
import { quoteFull } from './loan-repayment.service.js';

// Кредиты - заявка, скоринг, решение, подписание договора и выдача денег.
//
// Как живёт кредит:
//   заявка -> скоринг -> одобрена / на ручное рассмотрение / отказ -> клиент подписывает договор кодом ->
//   деньги на счёт -> платежи по графику при закрытии дня -> погашение (по графику, частичное или полное).
//
// Учёт - долг виден на ссудном счёте клиента (вид «loan») отрицательным остатком.
//   Выдача:          Дт ссудный счёт, Кт текущий счёт клиента.
//   Погашение долга - Дт текущий счёт, Кт ссудный счёт.
//   Проценты и пеня - Дт текущий счёт, Кт доходы банка.

const verifiedClient = (userId) => requireVerified(userId, 'Кредиты доступны после проверки анкеты сотрудником банка');

// Решение скоринга -> статус заявки.
const STATUS_BY_DECISION = { approve: 'approved', manual: 'manual_review', reject: 'rejected' };

// Что написать клиенту в уведомлении по каждому статусу заявки (заголовок и пояснение).
const APPLY_NOTICE = {
  approved: ['Кредит одобрен', 'Подпишите договор, чтобы получить деньги.'],
  manual_review: ['Заявка на рассмотрении', 'Её проверит кредитный специалист.'],
  rejected: ['Отказ по заявке на кредит', null]
};

/** Полных лет на дату (даты строками «ГГГГ-ММ-ДД»). */
function ageOn(birthDate, date) {
  const birth = String(birthDate).slice(0, 10);
  const age = Number(date.slice(0, 4)) - Number(birth.slice(0, 4));
  const hadBirthday = date.slice(5) >= birth.slice(5);
  return hadBirthday ? age : age - 1;
}

/** График платежей с первым платежом через месяц от даты. */
function scheduleFrom(date, { amount, rate, termMonths, type }) {
  return buildSchedule({
    principal: amount,
    annualPercent: Number(rate),
    type,
    dueDates: dueDatesFrom(date, termMonths)
  });
}

/** График по параметрам из калькулятора, ещё без заявки. */
export async function previewSchedule({ productId, amount, termMonths, type }) {
  const product = await loanModel.findProduct(productId);
  if (!product) throw new ValidationError({ productId: 'Выберите кредит' });
  checkTerms(product, amount, termMonths, type);
  const date = await bankDate();
  const rows = scheduleFrom(date, { amount, rate: product.rate_percent, termMonths, type });
  const total = rows.reduce((t, r) => t + r.total, 0);
  const principal = rows.reduce((t, r) => t + r.principal, 0);
  return { product, rows, startDate: date, total, overpay: total - principal };
}

/** Подходят ли сумма, срок и вид платежей под условия продукта. Ошибки по полям формы. */
function termsErrors(product, amount, termMonths, type) {
  const errors = {};
  if (!Number.isSafeInteger(amount) || amount < product.min_amount || amount > product.max_amount) {
    errors.amount = `Сумма от ${product.min_amount / 100} до ${product.max_amount / 100} BYN`;
  }
  if (!Number.isInteger(termMonths) || termMonths < product.min_term || termMonths > product.max_term) {
    errors.termMonths = `Срок от ${product.min_term} до ${product.max_term} месяцев`;
  }
  if (!['annuity', 'differentiated'].includes(type)) errors.scheduleType = 'Выберите вид платежей';
  return errors;
}

/** Сумма, срок и тип графика должны подходить продукту. */
function checkTerms(product, amount, termMonths, type) {
  const errors = termsErrors(product, amount, termMonths, type);
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/** Пороги скоринга из настроек банка. */
async function limits() {
  return {
    maxDti: await settingsModel.getNumber('loan.max_dti_percent'),
    autoLimit: await settingsModel.getNumber('loan.auto_limit'),
    approve: await settingsModel.getNumber('loan.score_approve'),
    manual: await settingsModel.getNumber('loan.score_manual')
  };
}

/**
 * Клиент подаёт заявку. Скоринг идёт сразу, и заявка тут же получает статус:
 * «одобрена», «ручное рассмотрение» или «отказ».
 * @param {number} userId
 * @param {{productId:number, amount:number, termMonths:number, scheduleType:string, targetAccountId:number, income:number, obligations:number, experienceMonths:number, dependents:number}} input
 */
export async function apply(userId, input) {
  const client = await verifiedClient(userId);
  const product = await loanModel.findProduct(input.productId);
  if (!product) throw new ValidationError({ productId: 'Выберите кредит' });
  const target = await checkApplicationForm(client, product, input);

  const today = await bankDate();
  const rate = Number(product.rate_percent);
  const [first] = scheduleFrom(today, {
    amount: input.amount,
    rate,
    termMonths: input.termMonths,
    type: input.scheduleType
  });
  // В анкете клиент пишет платежи в других банках. Наши собственные кредиты добавляем сами.
  const obligations = input.obligations + (await loanModel.monthlyPaymentsInBank(client.id));
  const { result, comment } = await score({
    age: ageOn(client.birth_date, today),
    income: input.income,
    obligations,
    newPayment: first.total,
    experienceMonths: input.experienceMonths,
    dependents: input.dependents,
    amount: input.amount,
    limits: await limits()
  });
  const status = STATUS_BY_DECISION[result.decision];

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
      // При доходе в пару рублей нагрузка выходит в тысячи процентов, а столбец DECIMAL(6,2) больше не вмещает.
      dti: Math.min(result.dti, 9999.99),
      score: result.score,
      notes: result.notes,
      status,
      comment,
      pdPercent: result.pdPercent ?? null,
      modelVersion: result.modelVersion ?? null
    });
    const [title, hint] = APPLY_NOTICE[status];
    await notify(
      userId,
      {
        type: 'loan',
        title,
        body: `Заявка № ${application.id}, ${money(input.amount)}. ${hint ?? comment ?? ''}`,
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

/** Проверяет анкету заявки целиком. Возвращает счёт, на который придут деньги. */
async function checkApplicationForm(client, product, input) {
  const errors = termsErrors(product, input.amount, input.termMonths, input.scheduleType);
  if (!Number.isSafeInteger(input.income) || input.income <= 0) errors.income = 'Укажите ежемесячный доход';
  if (!Number.isSafeInteger(input.obligations) || input.obligations < 0)
    errors.obligations = 'Укажите платежи по кредитам или 0';
  if (!Number.isInteger(input.experienceMonths) || input.experienceMonths < 0)
    errors.experienceMonths = 'Укажите стаж в месяцах';
  if (!Number.isInteger(input.dependents) || input.dependents < 0) errors.dependents = 'Укажите число иждивенцев';

  const target = await accountModel.findById(input.targetAccountId);
  const targetOk =
    target &&
    target.owner_client_id === client.id &&
    target.status === 'open' &&
    target.currency === 'BYN' &&
    ['current', 'savings'].includes(target.kind);
  if (!targetOk) errors.targetAccountId = 'Выберите счёт в BYN для зачисления кредита';

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return target;
}

/**
 * Скоринг заявки. Если обученная регрессионная модель включена в настройках, решает она,
 * иначе работает балльная карта. Возвращает результат и причину отказа (для отказа).
 */
async function score(input) {
  const card = scoreApplication(input);
  const useModel = (await settingsModel.getNumber('loan.scoring_regression')) === 1;
  const model = useModel ? await scoringService.activeModel() : null;
  const result = model ? await scoringService.assess(model, { ...input, dti: card.dti }, input.limits) : card;
  return { result, comment: rejectReason(result, input.limits.maxDti, Boolean(model)) };
}

/** Понятная клиенту причина отказа или null, если отказа нет. */
function rejectReason(result, maxDti, byModel) {
  if (result.decision !== 'reject') return null;
  if (result.dti > maxDti)
    return `Долговая нагрузка ${decimalComma(result.dti)} % выше допустимой (Инструкция Нацбанка № 149)`;
  if (byModel) return `Высокая вероятность дефолта по модели: ${decimalComma(result.pdPercent)} %`;
  return 'Низкий скоринговый балл';
}

/** Кредитный специалист решил судьбу заявки, которая ушла на ручное рассмотрение. */
export function decide(officerId, applicationId, { approve, comment }) {
  return withTransaction(async (db) => {
    const application = await loanModel.lockApplication(db, applicationId);
    if (!application) throw new NotFoundError('Заявка не найдена');
    if (application.status !== 'manual_review') throw new BusinessError('Заявка уже рассмотрена');
    const reason = String(comment ?? '').trim();
    if (!approve && !reason) throw new ValidationError({ comment: 'Укажите причину отказа' });
    await loanModel.decideApplication(db, applicationId, {
      status: approve ? 'approved' : 'rejected',
      comment: reason || null,
      userId: officerId
    });
    await notify(
      await clientModel.userIdOf(application.client_id, db),
      {
        type: 'loan',
        title: approve ? 'Кредит одобрен' : 'Отказ по заявке на кредит',
        body: approve
          ? `Заявка № ${applicationId}. Подпишите договор, чтобы получить деньги.`
          : `Заявка № ${applicationId}. Причина: ${reason}`,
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

/** Кредит для формы заявки - выбранный (id) или первый из каталога. */
export async function productForForm(id) {
  const product = id ? await loanModel.findProduct(id) : (await listProducts())[0];
  if (!product) throw new NotFoundError('Кредит не найден');
  return product;
}

/**
 * Пороги из настроек банка, по которым интерфейс показывает риск и долговую нагрузку.
 * Те же, по которым решает скоринг - экраны не держат своих копий чисел.
 */
export async function riskLimits() {
  return {
    pdApprove: await settingsModel.getNumber('loan.pd_approve'),
    pdManual: await settingsModel.getNumber('loan.pd_manual'),
    scoreApprove: await settingsModel.getNumber('loan.score_approve'),
    scoreManual: await settingsModel.getNumber('loan.score_manual'),
    maxDti: await settingsModel.getNumber('loan.max_dti_percent')
  };
}

/** Очередь специалиста - заявки на ручном рассмотрении и последние принятые решения. */
export async function queue() {
  return {
    applications: await loanModel.listByStatus('manual_review'),
    decided: await loanModel.listDecided(30),
    limits: await riskLimits()
  };
}

/**
 * Заявка для рассмотрения - анкета, скоринг, кредитная история клиента в банке и пороги, по которым
 * интерфейс рисует шкалу риска и долговой нагрузки.
 */
export async function reviewApplication(id) {
  const application = await loanModel.findApplication(id);
  if (!application) throw new NotFoundError('Заявка не найдена');
  return {
    application,
    history: await loanModel.clientCreditHistory(application.client_id, application.id),
    limits: await riskLimits()
  };
}

/** Заявка клиента. Чужая заявка выглядит как несуществующая. */
export async function applicationForClient(userId, id) {
  const client = await clientOf(userId);
  const application = await loanModel.findApplication(id);
  if (!application || application.client_id !== client.id) throw new NotFoundError('Заявка не найдена');
  return application;
}

/** Присылает код, которым клиент подпишет договор. */
export async function requestSignCode(userId, applicationId) {
  const application = await applicationForClient(userId, applicationId);
  if (application.status !== 'approved') throw new BusinessError('Подписать можно только одобренную заявку');
  return otpService.issue(userId, `loan:${applicationId}`);
}

/** Клиент подписал договор кодом - открываем ссудный счёт, строим график и выдаём деньги. */
export async function sign(userId, applicationId, code) {
  const application = await applicationForClient(userId, applicationId);
  if (application.status !== 'approved') throw new BusinessError('Подписать можно только одобренную заявку');
  await otpService.verify(userId, `loan:${applicationId}`, code);
  return withTransaction(async (db) => {
    // Статус проверяем ещё раз под блокировкой - два одновременных подписания не должны выдать кредит дважды.
    const locked = await loanModel.lockApplication(db, applicationId);
    if (locked.status !== 'approved') throw new BusinessError('Заявка уже обработана');
    const today = await bankDate(db);
    const account = await openProductAccount(db, {
      clientId: locked.client_id,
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
    const rows = scheduleFrom(today, {
      amount: locked.amount,
      rate: locked.rate_percent,
      termMonths: locked.term_months,
      type: locked.schedule_type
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

/** Кредит для страницы клиента - график, дни просрочки, ближайший платёж и сумма полного погашения. */
export async function getLoan(userId, id) {
  const client = await clientOf(userId);
  const loan = await loanModel.findLoanForClient(id, client.id);
  if (!loan) throw new NotFoundError('Кредит не найден');
  const schedule = await loanModel.schedule(loan.id);
  const today = await bankDate();
  const overdue = schedule.filter((r) => r.status === 'overdue');
  // dpd (days past due) - сколько дней длится самая старая просрочка
  const dpd = overdue.length ? daysBetween(overdue[0].due_date, today) : 0;
  const next = schedule.find((r) => r.status === 'planned' || r.status === 'overdue') ?? null;
  const quote = loan.status === 'active' ? quoteFull(loan, schedule, today) : null;
  return { loan, schedule, dpd, next, quote, today };
}
