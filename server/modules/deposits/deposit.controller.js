import { AppError, ValidationError } from '../../shared/errors.js';
import { parseAmount } from '../../shared/money.js';
import * as accountService from '../accounts/account.service.js';
import * as depositService from './deposit.service.js';

/**
 * Каталог вкладов: открыт гостю. У вошедшего клиента к каталогу добавляется список его вкладов.
 * @returns {{products: object[], mine: object[]}}
 */
export async function index(req, res) {
  const products = await depositService.listProducts();
  const mine = req.user?.role_code === 'client' ? await depositService.listForClient(req.user.id) : [];
  res.json({ products, mine });
}

/** Данные страницы открытия вклада: выбранный вклад, вклады той же валюты и подходящие счета списания. */
export async function showNew(req, res) {
  // без выбранного продукта форма открывается с первым из каталога
  const product = req.query.product
    ? await depositService.findProduct(Number(req.query.product))
    : (await depositService.listProducts())[0];
  if (!product) throw new AppError('Вклад не найден', 404);
  const accounts = (await accountService.operationalAccounts(req.user.id, { currency: product.currency })).map((a) => ({
    id: a.id,
    title: a.title,
    iban: a.iban,
    balance: a.balance,
    currency: a.currency
  }));
  const products = (await depositService.listProducts()).filter((p) => p.currency === product.currency);
  res.json({ product, products, accounts });
}

/** Расчёт дохода для калькулятора на странице открытия вклада. Открыт без входа. */
export async function calc(req, res) {
  const amount = parseAmount(req.query.amount);
  const r = amount === null ? null : await depositService.quoteProduct(Number(req.query.product), amount);
  if (!r) return res.json({ ok: false });
  res.json({ ok: true, ...r });
}

/** Открытие вклада. Возвращает номер вклада, по нему страница переходит к его карточке. */
export async function create(req, res) {
  const amount = parseAmount(req.body.amount);
  if (amount === null) throw new ValidationError({ amount: 'Введите сумму, например 1000,00' });
  const deposit = await depositService.openDeposit(req.user.id, {
    productId: Number(req.body.productId),
    sourceAccountId: Number(req.body.sourceAccountId),
    amount
  });
  res.status(201).json({ id: deposit.id });
}

/** Карточка вклада: данные, доля прошедшего срока и остаток дней. */
export async function show(req, res) {
  res.json(await depositService.getWithProgress(req.user.id, Number(req.params.id)));
}

/** Расчёт досрочного закрытия: что получит клиент. */
export async function showClose(req, res) {
  res.json({ quote: await depositService.earlyCloseQuote(req.user.id, Number(req.params.id)) });
}

/** Досрочное закрытие вклада. Возвращает расчёт с суммой, зачисленной на текущий счёт. */
export async function close(req, res) {
  res.json(await depositService.closeEarly(req.user.id, Number(req.params.id)));
}
