import { AppError, ValidationError } from '../../shared/errors.js';
import { parseAmount } from '../../shared/money.js';
import * as accountService from '../accounts/account.service.js';
import { deliverCode, demoCodeFor, clearDemoCode } from '../auth/otp.session.js';
import * as loanService from './loan.service.js';
import * as repaymentService from './loan-repayment.service.js';
import { isClient } from '../../shared/roles.js';

/**
 * Каталог кредитов - открыт гостю. У вошедшего клиента к каталогу добавляются его кредиты и заявки.
 * @returns {{products: object[], loans: object[], applications: object[]}}
 */
export async function index(req, res) {
  const products = await loanService.listProducts();
  const mine = isClient(req.user) ? await loanService.listForClient(req.user.id) : { loans: [], applications: [] };
  res.json({ products, ...mine });
}

/** Данные страницы заявки - выбранный кредит, счета в BYN для зачисления и предел долговой нагрузки. */
export async function showNew(req, res) {
  // без выбранного продукта форма открывается с первым из каталога
  const product = await loanService.productForForm(Number(req.query.product) || null);
  const accounts = await accountService.formAccounts(req.user.id, { currency: 'BYN' });
  const { maxDti } = await loanService.riskLimits();
  res.json({ product, accounts, maxDti });
}

/** Расчёт графика по введённым условиям для калькулятора. Открыт без входа. */
export async function calc(req, res) {
  try {
    const { rows, total, overpay } = await loanService.previewSchedule({
      productId: Number(req.query.product),
      amount: parseAmount(req.query.amount),
      termMonths: Number(req.query.term),
      type: req.query.type
    });
    res.json({ ok: true, rows, total, overpay });
  } catch (error) {
    if (error instanceof AppError) return res.json({ ok: false, errors: error.fields ?? { common: error.message } });
    throw error;
  }
}

/** Подача заявки. Скоринг выполняется сразу, в ответе номер заявки и её статус. */
export async function create(req, res) {
  const b = req.body;
  // суммы разбираются здесь, все поля формы проверяет сервис одним списком ошибок
  const application = await loanService.apply(req.user.id, {
    productId: Number(b.productId),
    amount: parseAmount(b.amount),
    termMonths: Number(b.termMonths),
    scheduleType: b.scheduleType,
    targetAccountId: Number(b.targetAccountId),
    income: parseAmount(b.income),
    obligations: b.obligations === '' || b.obligations === undefined ? 0 : parseAmount(b.obligations),
    experienceMonths: Number(b.experienceMonths),
    dependents: Number(b.dependents || 0)
  });
  res.status(201).json({ id: application.id, status: application.status });
}

/** Заявка клиента со скоринговыми пояснениями; demoCode есть, только если код выдан в учебном режиме. */
export async function showApplication(req, res) {
  const application = await loanService.applicationForClient(req.user.id, Number(req.params.id));
  res.json({ application, demoCode: demoCodeFor(req, `loan-${application.id}`) });
}

/** Выдаёт код подписания договора - письмом на почту, а без почты (не в промышленном режиме) возвращает его в ответе. */
export async function sendCode(req, res) {
  const id = Number(req.params.id);
  const code = await loanService.requestSignCode(req.user.id, id);
  res.json(await deliverCode(req, { intentId: `loan-${id}`, code, label: 'подписания кредитного договора' }));
}

/** Подписание договора кодом - деньги зачисляются на счёт. Возвращает номер кредита. */
export async function sign(req, res) {
  const loan = await loanService.sign(req.user.id, Number(req.params.id), req.body.code);
  clearDemoCode(req, `loan-${req.params.id}`);
  res.json({ id: loan.id });
}

/** Кредит с графиком, ближайшим платежом, просрочкой и расчётом полного погашения. */
export async function show(req, res) {
  res.json(await loanService.getLoan(req.user.id, Number(req.params.id)));
}

/** Очередной платёж - ближайший платёж графика оплачивается сегодня, возвращает сумму и дату следующего. */
export async function payNext(req, res) {
  res.json(await repaymentService.payNext(req.user.id, Number(req.params.id)));
}

/** Полное досрочное погашение - возвращает расчёт (долг, проценты, пеня, итог). */
export async function repayFull(req, res) {
  res.json(await repaymentService.repayFull(req.user.id, Number(req.params.id)));
}

/** Частичное досрочное погашение - mode «term» сокращает срок, «payment» снижает платёж. */
export async function repayPartial(req, res) {
  const amount = parseAmount(req.body.amount);
  if (amount === null) throw new ValidationError({ amount: 'Введите сумму, например 500,00' });
  res.json(await repaymentService.repayPartial(req.user.id, Number(req.params.id), { amount, mode: req.body.mode }));
}
