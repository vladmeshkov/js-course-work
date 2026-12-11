import { parseAmount } from '../../shared/money.js';
import { isCurrency } from '../../shared/currencies.js';
import * as ratesService from './rates.service.js';

/** Курсы банка. */
export async function index(req, res) {
  res.json({ rates: await ratesService.bankRates() });
}

/** Расчёт для конвертера на странице курсов. */
export async function convert(req, res) {
  const { from, to } = req.query;
  const amount = parseAmount(req.query.amount);
  if (!isCurrency(from) || !isCurrency(to) || amount === null) return res.json({ ok: false });
  res.json({ ok: true, result: await ratesService.convert({ from, to, amount }) });
}
