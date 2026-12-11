import { ValidationError } from '../../shared/errors.js';
import { parseAmount } from '../../shared/money.js';
import * as accountService from './account.service.js';
import * as topupService from './topup.service.js';

/** Список счетов клиента. */
export async function list(req, res) {
  const client = await accountService.clientOf(req.user.id);
  res.json({ accounts: await accountService.listForClient(client.id) });
}

/** Счёт и последние операции по нему. */
export async function show(req, res) {
  res.json(await accountService.getWithOperations(req.user.id, Number(req.params.id)));
}

/** Открытие счёта - возвращает номер нового счёта, переход на его страницу делает клиент. */
export async function create(req, res) {
  const account = await accountService.openForUser(req.user.id, { kind: req.body.kind, currency: req.body.currency });
  res.status(201).json({ status: 'ok', id: account.id, message: 'Счёт открыт' });
}

/** Закрытие счёта с нулевым остатком. */
export async function close(req, res) {
  await accountService.closeForUser(req.user.id, Number(req.params.id));
  res.json({ status: 'ok', message: 'Счёт закрыт' });
}

/** Учебное пополнение счёта. */
export async function topup(req, res) {
  const amount = parseAmount(req.body.amount);
  if (amount === null) throw new ValidationError({ amount: 'Введите сумму, например 150 или 150,50' });
  const result = await topupService.topup(req.user.id, Number(req.params.id), {
    amount,
    source: req.body.source,
    key: req.body.key
  });
  res.status(201).json({ status: 'ok', ...result, message: 'Счёт пополнен' });
}
