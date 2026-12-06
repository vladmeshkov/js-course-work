import { withTransaction } from '../../db/pool.js';
import { config } from '../../config/index.js';
import { AppError, BusinessError, ValidationError } from '../../shared/errors.js';
import { daysBetween, formatDate } from '../../shared/dates.js';
import { interestForPeriod } from '../../shared/interest.js';
import { buildIban } from '../../shared/iban.js';
import { percentOf } from '../../shared/money.js';
import { buildSchedule, dueDatesFrom, rebuildAfterPrepayment } from './schedule.js';
import { scoreApplication } from './scoring-card.js';
import * as accountModel from '../accounts/account.model.js';
import * as clientModel from '../clients/client.model.js';
import * as loanModel from './loan.model.js';
import * as settingsModel from '../settings/settings.model.js';
import { BALANCE_CODES, ensureInternalAccount } from '../accounts/account.service.js';
import * as auditService from '../audit/audit.service.js';
import { notify, money } from '../notifications/notification.service.js';
import * as scoringService from './scoring.service.js';
import * as ledgerService from '../ledger/ledger.service.js';
import * as otpService from '../auth/otp.service.js';
import { requireVerified } from '../clients/client.service.js';
import { currentBankDate as bankDate } from '../../shared/bank-date.js';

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
        ? `Долговая нагрузка ${String(result.dti).replace('.', ',')} % выше допустимой (Инструкция Нацбанка № 149)`
        : model
          ? `Высокая вероятность дефолта по модели: ${String(result.pdPercent).replace('.', ',')} %`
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
    if (!application) throw new AppError('Заявка не найдена', 404);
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
export const findProduct = (id) => loanModel.findProduct(id);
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
  if (!application) return null;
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
  if (!client || !application || application.client_id !== client.id) throw new AppError('Заявка не найдена', 404);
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
  if (!loan) throw new AppError('Кредит не найден', 404);
  const schedule = await loanModel.schedule(loan.id);
  const today = await bankDate();
  const overdue = schedule.filter((r) => r.status === 'overdue');
  const dpd = overdue.length ? daysBetween(String(overdue[0].due_date).slice(0, 10), today) : 0;
  const next = schedule.find((r) => r.status === 'planned' || r.status === 'overdue') ?? null;
  const quote = loan.status === 'active' ? quoteFull(loan, schedule, today) : null;
  return { loan, schedule, dpd, next, quote, today };
}

/** Сумма полного досрочного погашения: долг, проценты с даты последней оплаты и начисленная пеня. */
function quoteFull(loan, schedule, today) {
  const interest = interestForPeriod(
    loan.principal_balance,
    Number(loan.rate_percent),
    String(loan.last_paid_date).slice(0, 10),
    today
  );
  const penalty = schedule.filter((r) => r.status === 'overdue').reduce((t, r) => t + r.penalty, 0);
  // проценты, оплаченные «Очередным платежом» вперёд, за непрошедшие дни возвращаются (уменьшают сумму к оплате)
  const refund = unusedInterest(loan, schedule, today);
  const total = loan.principal_balance + interest + penalty - refund;
  return { principal: loan.principal_balance, interest, penalty, refund, total };
}

/** Неиспользованная часть процентов оплаченного заранее платежа: пропорционально дням от сегодня до его даты. */
function unusedInterest(loan, schedule, today) {
  const lastPaid = String(loan.last_paid_date).slice(0, 10);
  if (lastPaid <= today) return 0;
  const i = schedule.findIndex((r) => r.status === 'paid' && String(r.due_date).slice(0, 10) === lastPaid);
  if (i < 0) return 0;
  const start = i > 0 ? String(schedule[i - 1].due_date).slice(0, 10) : String(loan.opened_date).slice(0, 10);
  const period = daysBetween(start, lastPaid);
  return period > 0 ? Math.round((schedule[i].interest * daysBetween(today, lastPaid)) / period) : 0;
}

async function chargeInstallment(db, loan, row, penalty, initiatedBy = null) {
  const income = await ensureInternalAccount(db, 'income', 'BYN');
  const entries = [];
  if (row.principal > 0)
    entries.push({ debit: loan.payout_account_id, credit: loan.account_id, amount: row.principal, currency: 'BYN' });
  if (row.interest + penalty > 0)
    entries.push({ debit: loan.payout_account_id, credit: income.id, amount: row.interest + penalty, currency: 'BYN' });
  await ledgerService.post(
    { type: 'loan_payment', description: `Платёж по кредиту, договор № ${loan.id}, № ${row.no}`, initiatedBy, entries },
    db
  );
}

async function canPay(db, accountId, amount) {
  const account = await accountModel.findById(accountId, db);
  if (account.status !== 'open') return false;
  return account.balance - (await accountModel.heldAmount(db, accountId)) - account.min_balance >= amount;
}

/**
 * Обслуживание кредитов при закрытии операционного дня.
 * Платёж, срок которого наступил, списывается со счёта клиента. Если денег не хватает, платёж уходит на просрочку,
 * по нему каждый день начисляется пеня, а списание повторяется при следующих закрытиях дня.
 * @param {import('../../db/pool.js').Db} db
 * @param {string} date
 * @returns {Promise<{paid:number, overdue:number, closed:number}>}
 */
export async function processLoans(db, date) {
  const penaltyPercent = await settingsModel.getNumber('loan.penalty_percent_day', db);
  const stats = { paid: 0, overdue: 0, closed: 0 };
  for (const loan of await loanModel.lockActiveLoans(db)) {
    let paidLast = null;
    // платежи гасятся строго по порядку: если на ранний платёж денег не хватило, поздние не списываются,
    // иначе проценты по раннему платежу никогда не будут взысканы (last_paid_date ушла бы вперёд)
    let blocked = false;
    for (const row of await loanModel.dueInstallments(db, loan.id, date)) {
      const due = String(row.due_date).slice(0, 10);
      let penalty = row.penalty;
      if (row.status === 'overdue') {
        const from = row.penalty_from ? String(row.penalty_from).slice(0, 10) : due;
        const days = daysBetween(from, date);
        if (days > 0) penalty += percentOf((row.principal + row.interest) * days, penaltyPercent);
      }
      const total = row.principal + row.interest + penalty;
      if (!blocked && (await canPay(db, loan.payout_account_id, total))) {
        await chargeInstallment(db, loan, row, penalty);
        await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: date, penalty, penalty_from: null });
        loan.principal_balance -= row.principal;
        paidLast = due;
        stats.paid += 1;
        await notify(
          loan.user_id,
          {
            type: 'loan',
            title: 'Списан платёж по кредиту',
            body: `Договор № ${loan.id}: ${money(total)}${penalty ? `, в том числе пеня ${money(penalty)}` : ''}`,
            link: `/loans/${loan.id}`
          },
          db
        );
      } else {
        blocked = true;
        await loanModel.markInstallment(db, row.id, { status: 'overdue', penalty, penalty_from: date });
        if (row.status === 'planned') {
          await notify(
            loan.user_id,
            {
              type: 'loan',
              title: 'Просрочен платёж по кредиту',
              body: `Договор № ${loan.id}: на счёте не хватило ${money(total)}. Пополните счёт, начисляется пеня.`,
              link: `/loans/${loan.id}`
            },
            db
          );
        }
        stats.overdue += 1;
      }
    }
    if (paidLast) {
      const patch = { principal_balance: loan.principal_balance, last_paid_date: paidLast };
      const left = (await loanModel.schedule(loan.id, db)).filter(
        (r) => r.status === 'planned' || r.status === 'overdue'
      );
      if (!left.length && loan.principal_balance === 0) {
        patch.status = 'closed';
        patch.closed_date = date;
        await accountModel.close(db, loan.account_id);
        stats.closed += 1;
      }
      await loanModel.updateLoan(db, loan.id, patch);
    }
  }
  return stats;
}

/**
 * Очередной платёж раньше срока: ближайший неоплаченный платёж графика (просроченный - вместе с пеней)
 * списывается сегодня и считается оплаченным, следующая дата платежа сдвигается на следующий по графику месяц.
 * Проценты в плановом платеже начислены по дату платежа, поэтому last_paid_date = дата платежа.
 * @param {number} userId
 * @param {number} loanId
 */
export async function payNext(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new AppError('Кредит не найден', 404);
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const row = schedule.find((r) => r.status === 'overdue' || r.status === 'planned');
    if (!row) throw new BusinessError('Неоплаченных платежей нет');
    const due = String(row.due_date).slice(0, 10);
    let penalty = row.penalty;
    if (row.status === 'overdue') {
      const penaltyPercent = await settingsModel.getNumber('loan.penalty_percent_day', db);
      const days = daysBetween(row.penalty_from ? String(row.penalty_from).slice(0, 10) : due, today);
      if (days > 0) penalty += percentOf((row.principal + row.interest) * days, penaltyPercent);
    }
    const total = row.principal + row.interest + penalty;
    if (!(await canPay(db, loan.payout_account_id, total)))
      throw new BusinessError(`На счёте не хватает денег: нужно ${money(total)}`, 'insufficient_funds');
    await chargeInstallment(db, loan, row, penalty, userId);
    await loanModel.markInstallment(db, row.id, { status: 'paid', paid_date: today, penalty, penalty_from: null });
    const principalBalance = loan.principal_balance - row.principal;
    const patch = { principal_balance: principalBalance, last_paid_date: due > today ? due : today };
    const left = schedule.filter((r) => r.id !== row.id && (r.status === 'planned' || r.status === 'overdue'));
    if (!left.length && principalBalance === 0) {
      patch.status = 'closed';
      patch.closed_date = today;
      await accountModel.close(db, loan.account_id);
    }
    await loanModel.updateLoan(db, loan.id, patch);
    const next = left[0] ? String(left[0].due_date).slice(0, 10) : null;
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Платёж по кредиту внесён',
        body: `Договор № ${loan.id}: ${money(total)} за ${formatDate(due)}.${next ? ` Следующий платёж ${formatDate(next)}.` : ' Кредит погашен.'}`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.pay_next', entity: 'loan', entityId: loan.id, details: { no: row.no, total } },
      db
    );
    return { paid: total, due, next, closed: patch.status === 'closed' };
  });
}

/** Полное досрочное погашение. */
export async function repayFull(userId, loanId) {
  const client = await verifiedClient(userId);
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new AppError('Кредит не найден', 404);
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const today = await bankDate(db);
    const schedule = await loanModel.schedule(loan.id, db);
    const q = quoteFull(loan, schedule, today);
    const income = await ensureInternalAccount(db, 'income', 'BYN');
    const entries = [{ debit: loan.payout_account_id, credit: loan.account_id, amount: q.principal, currency: 'BYN' }];
    if (q.interest + q.penalty > 0)
      entries.push({
        debit: loan.payout_account_id,
        credit: income.id,
        amount: q.interest + q.penalty,
        currency: 'BYN'
      });
    if (q.refund > 0)
      entries.push({ debit: income.id, credit: loan.payout_account_id, amount: q.refund, currency: 'BYN' });
    await ledgerService.post(
      {
        type: 'loan_payoff',
        description: `Полное погашение кредита, договор № ${loan.id}`,
        initiatedBy: userId,
        entries
      },
      db
    );
    await loanModel.cancelPlanned(db, loan.id);
    await loanModel.updateLoan(db, loan.id, {
      principal_balance: 0,
      status: 'closed',
      closed_date: today,
      last_paid_date: today
    });
    await accountModel.close(db, loan.account_id);
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Кредит погашен',
        body: `Договор № ${loan.id}: списано ${money(q.total)}`,
        link: '/loans'
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.payoff', entity: 'loan', entityId: loan.id, details: { total: q.total } },
      db
    );
    return q;
  });
}

/**
 * Частичное досрочное погашение: гасится часть долга и проценты за прошедшие дни.
 * mode 'term' сокращает срок при прежнем платеже, 'payment' уменьшает платёж при прежнем сроке.
 * @param {number} userId
 * @param {number} loanId
 * @param {{amount:number, mode:'term'|'payment'}} p amount: сумма в погашение долга, копейки
 */
export async function repayPartial(userId, loanId, { amount, mode }) {
  const client = await verifiedClient(userId);
  if (!['term', 'payment'].includes(mode))
    throw new ValidationError({ mode: 'Выберите, что уменьшить: срок или платёж' });
  return withTransaction(async (db) => {
    const loan = await loanModel.lockLoan(db, loanId);
    if (!loan || loan.client_id !== client.id) throw new AppError('Кредит не найден', 404);
    if (loan.status !== 'active') throw new BusinessError('Кредит уже погашен');
    const schedule = await loanModel.schedule(loan.id, db);
    if (schedule.some((r) => r.status === 'overdue')) throw new BusinessError('Сначала погасите просроченные платежи');
    if (!Number.isSafeInteger(amount) || amount <= 0)
      throw new ValidationError({ amount: 'Введите сумму больше нуля' });
    if (amount >= loan.principal_balance)
      throw new ValidationError({ amount: 'Сумма не меньше остатка долга. Выберите полное погашение' });

    const today = await bankDate(db);
    // после «Очередного платежа» проценты оплачены вперёд, по дату того платежа: за этот период не берём их снова
    const lastPaid = String(loan.last_paid_date).slice(0, 10);
    const paidThrough = lastPaid > today ? lastPaid : today;
    const accrued = interestForPeriod(loan.principal_balance, Number(loan.rate_percent), lastPaid, today);
    const income = await ensureInternalAccount(db, 'income', 'BYN');
    const entries = [{ debit: loan.payout_account_id, credit: loan.account_id, amount, currency: 'BYN' }];
    if (accrued > 0)
      entries.push({ debit: loan.payout_account_id, credit: income.id, amount: accrued, currency: 'BYN' });
    await ledgerService.post(
      {
        type: 'loan_partial',
        description: `Частичное досрочное погашение, договор № ${loan.id}`,
        initiatedBy: userId,
        entries
      },
      db
    );

    const remaining = schedule.filter((r) => r.status === 'planned');
    const newBalance = loan.principal_balance - amount;
    const nextDue = String(remaining[0].due_date).slice(0, 10);
    const currentPayment =
      loan.schedule_type === 'annuity'
        ? remaining[0].principal + remaining[0].interest
        : Math.floor(loan.principal_balance / remaining.length);
    const rows = rebuildAfterPrepayment({
      balance: newBalance,
      annualPercent: Number(loan.rate_percent),
      type: loan.schedule_type,
      mode,
      dueDates: remaining.map((r) => String(r.due_date).slice(0, 10)),
      currentPayment,
      firstNo: remaining[0].no,
      firstInterest: interestForPeriod(newBalance, Number(loan.rate_percent), paidThrough, nextDue)
    });
    await loanModel.deletePlanned(db, loan.id);
    await loanModel.insertInstallments(db, loan.id, rows);
    await loanModel.updateLoan(db, loan.id, { principal_balance: newBalance, last_paid_date: paidThrough });
    await notify(
      userId,
      {
        type: 'loan',
        title: 'Досрочный платёж принят',
        body: `Договор № ${loan.id}: остаток долга ${money(newBalance)}, график пересчитан`,
        link: `/loans/${loan.id}`
      },
      db
    );
    await auditService.log(
      { userId, action: 'loan.partial', entity: 'loan', entityId: loan.id, details: { amount, mode } },
      db
    );
    return { paid: amount + accrued, accrued, newBalance, installments: rows.length };
  });
}

/**
 * Напоминания о предстоящих платежах: за 3 дня до даты платежа, один раз по каждому платежу.
 * @returns {Promise<number>} сколько напоминаний отправлено
 */
export async function sendReminders(db, date) {
  const rows = await loanModel.installmentsToRemind(db, date);
  for (const r of rows) {
    await notify(
      r.user_id,
      {
        type: 'loan',
        title: 'Скоро платёж по кредиту',
        body: `Договор № ${r.loan_id}: ${money(r.principal + r.interest)} до ${formatDate(r.due_date)}. Проверьте остаток на счёте.`,
        link: `/loans/${r.loan_id}`
      },
      db
    );
    await loanModel.markReminded(db, r.id);
  }
  return rows.length;
}
