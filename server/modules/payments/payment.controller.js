import { ValidationError } from '../../shared/errors.js';
import { amountForInput, parseAmount } from '../../shared/money.js';
import { parseId, text } from '../../shared/validate.js';
import * as accountService from '../accounts/account.service.js';
import { sendPdf } from '../../shared/respond.js';
import { receiptPdf as receiptView } from './receipt.view.js';
import * as paymentService from './payment.service.js';

/** Платежи и переводы: шаблоны, автоплатежи, последние платежи. */
export async function hub(req, res) {
  res.json(await paymentService.overview(req.user.id));
}

/** Каталог: категории, результаты поиска (если задан q), популярное, шаблоны и автоплатежи. */
export async function catalog(req, res) {
  const q = String(req.query.q ?? '').trim();
  const city = String(req.query.city ?? '');
  const categories = await paymentService.catalog.categories();
  const found = q ? await paymentService.catalog.providers({ q, city }) : [];
  const popular = await paymentService.catalog.popular();
  const { templates, autopayments } = await paymentService.overview(req.user.id);
  res.json({ categories, found, q, city, popular, templates, autopayments });
}

export async function category(req, res) {
  const category = await paymentService.catalog.category(parseId(req.params.id));
  const city = String(req.query.city ?? '');
  res.json({
    category,
    city,
    cities: await paymentService.catalog.cities(),
    providers: await paymentService.catalog.providers({ categoryId: category.id, city })
  });
}

/** Данные формы оплаты: получатель, счета в BYN, прошлые платежи и (если открыт шаблон) предзаполненные значения. */
export async function showPay(req, res) {
  const provider = await paymentService.catalog.provider(parseId(req.params.providerId));
  let form = {};
  if (req.query.template) {
    const t = await paymentService.getTemplate(req.user.id, parseId(req.query.template, 'Шаблон не найден'));
    form = {
      requisite: t.requisite,
      fromAccountId: t.from_account_id,
      amount: t.amount ? amountForInput(t.amount) : ''
    };
  }
  const accounts = await accountService.operationalAccounts(req.user.id, { currency: 'BYN' });
  res.json({
    provider,
    icon: provider.icon,
    form,
    accounts: accounts.map((a) => ({
      id: a.id,
      title: a.title,
      iban: a.iban,
      currency: a.currency,
      balance: a.balance,
      held: Number(a.held || 0),
      status: a.status
    })),
    history: await paymentService.historyFor(req.user.id, provider.id)
  });
}

/** Оплата услуги. В ответе идентификатор платежа: по нему клиент открывает квитанцию. */
export async function pay(req, res) {
  const b = req.body;
  const amount = parseAmount(b.amount);
  if (amount === null) throw new ValidationError({ amount: 'Введите сумму, например 25,40' });
  const payment = await paymentService.pay(req.user.id, {
    providerId: Number(b.providerId),
    fromAccountId: Number(b.fromAccountId),
    amount,
    requisite: b.requisite,
    templateName: b.saveTemplate === 'on' ? text(b.templateName) || 'Мой платёж' : '',
    saveAmount: b.saveAmount === 'on',
    key: b.key
  });
  res.status(201).json({ id: payment.id });
}

export async function receipt(req, res) {
  res.json({ receipt: await paymentService.getReceipt(req.user.id, parseId(req.params.id, 'Платёж не найден')) });
}

export async function deleteTemplate(req, res) {
  await paymentService.removeTemplate(req.user.id, parseId(req.params.id, 'Шаблон не найден'));
  res.json({ status: 'ok', message: 'Шаблон удалён' });
}

export async function createAutopay(req, res) {
  const amount = parseAmount(req.body.amount);
  if (amount === null) throw new ValidationError({ amount: 'Введите сумму' });
  await paymentService.createAutopayment(req.user.id, {
    templateId: parseId(req.params.id, 'Шаблон не найден'),
    amount,
    day: Number(req.body.day)
  });
  res.status(201).json({ status: 'ok', message: 'Автоплатёж включён' });
}

export async function cancelAutopay(req, res) {
  await paymentService.cancelAutopayment(req.user.id, parseId(req.params.id, 'Автоплатёж не найден'));
  res.json({ status: 'ok', message: 'Автоплатёж отключён' });
}

/** Квитанция об оплате в PDF. */
export async function receiptPdf(req, res) {
  const r = await paymentService.getReceipt(req.user.id, Number(req.params.id));
  sendPdf(res, receiptView(r), `kvitanciya-${r.id}.pdf`);
}
