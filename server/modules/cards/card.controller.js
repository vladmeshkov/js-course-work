import { oneOf } from '../../shared/validate.js';
import { parseAmount } from '../../shared/money.js';
import * as accountService from '../accounts/account.service.js';
import * as cardService from './card.service.js';

// флажок формы приходит как 'on', из JSON - как true
const isChecked = (value) => value === 'on' || value === true;

/** Карты клиента и названия платёжных систем. Если карты есть, страница сразу открывает первую. */
export async function index(req, res) {
  res.json({ cards: await cardService.listForClient(req.user.id), systems: cardService.SYSTEMS });
}

/** Данные формы выпуска - счета, к которым можно привязать карту, и платёжные системы. */
export async function showNew(req, res) {
  const accounts = await accountService.formAccounts(req.user.id);
  res.json({ accounts, systems: cardService.SYSTEMS });
}

/** Выпуск карты. Номер и CVV отдаются один раз в этом ответе и нигде на сервере не сохраняются в открытом виде. */
export async function create(req, res) {
  const card = await cardService.issueCard(req.user.id, {
    accountId: Number(req.body.accountId),
    system: req.body.system,
    pin: req.body.pin
  });
  res.status(201).json({ id: card.id, secret: { id: card.id, number: card.number, cvv: card.cvv } });
}

/** Карта, её операции и остальные карты клиента. */
export async function show(req, res) {
  const id = Number(req.params.id);
  const data = await cardService.getForClient(req.user.id, id);
  res.json({ ...data, systems: cardService.SYSTEMS, cards: await cardService.listForClient(req.user.id) });
}

/** Блокировка или разблокировка карты клиентом. */
export async function block(req, res) {
  const unblock = oneOf(req.body.action, ['block', 'unblock'], 'action', 'Неизвестное действие') === 'unblock';
  await cardService.setBlocked(req.user.id, Number(req.params.id), !unblock);
  res.json({ status: 'ok', message: unblock ? 'Карта разблокирована' : 'Карта заблокирована' });
}

export async function close(req, res) {
  await cardService.closeCard(req.user.id, Number(req.params.id));
  res.json({ status: 'ok', message: 'Карта закрыта' });
}

/** Лимиты по карте на операцию, день и месяц. */
export async function limits(req, res) {
  const b = req.body;
  const parsed = {
    perOp: parseAmount(b.perOp),
    daily: parseAmount(b.daily),
    monthly: parseAmount(b.monthly),
    online: isChecked(b.online)
  };
  await cardService.updateLimits(req.user.id, Number(req.params.id), parsed);
  res.json({ status: 'ok', message: 'Лимиты сохранены' });
}

/** Учебная покупка по карте, чтобы проверить лимиты. */
export async function purchase(req, res) {
  const amount = parseAmount(req.body.amount);
  await cardService.purchase(req.user.id, Number(req.params.id), {
    amount,
    online: isChecked(req.body.online),
    place: req.body.place
  });
  res.json({ status: 'ok', message: 'Операция выполнена' });
}
