import { parseAmount } from '../../shared/money.js';
import { parseId } from '../../shared/validate.js';
import { clearDemoCode, deliverCode, demoCodeFor } from '../auth/otp.session.js';
import * as accountService from '../accounts/account.service.js';
import * as interbankService from './interbank.service.js';

/** Числовой идентификатор из адреса; иначе 404. */
const idOf = (req) => parseId(req.params.id, 'Перевод не найден');

/** Перевод для списка клиента - без оценки риска, она внутренняя. */
const transferView = (t) => ({
  id: t.id,
  status: t.status,
  amount: t.amount,
  fee: t.fee,
  counterparty_name: t.counterparty_name,
  counterparty_iban: t.counterparty_iban,
  bank_name: t.bank_name,
  reject_reason: t.reject_reason ?? null
});

/** Данные формы - счета в BYN, банки клиринга и история переводов. */
export async function showForm(req, res) {
  res.json({
    accounts: await accountService.formAccounts(req.user.id, { currency: 'BYN' }),
    banks: (await interbankService.banks()).map((b) => ({ code: b.code, name: b.name, active: Boolean(b.active) })),
    history: (await interbankService.listForUser(req.user.id)).map(transferView)
  });
}

/** Новый перевод в другой банк. Дальше нужно подтвердить кодом. */
export async function create(req, res) {
  const b = req.body;
  const amount = parseAmount(b.amount);
  const r = await interbankService.createTransfer(req.user.id, {
    fromAccountId: Number(b.fromAccountId),
    iban: b.iban,
    name: b.name,
    amount,
    purpose: b.purpose
  });
  const { sentTo, demoCode } = await deliverCode(req, {
    intentId: r.transfer.id,
    code: r.otpCode,
    label: 'подтверждения перевода в другой банк'
  });
  res.status(201).json({ id: r.transfer.id, sentTo, demoCode });
}

/** Данные экрана подтверждения. Если перевод уже не ждёт кода (status не pending_otp), клиент уходит к списку переводов. */
export async function showConfirm(req, res) {
  const transfer = await interbankService.getForUser(req.user.id, idOf(req));
  res.json({
    transfer: transferView(transfer),
    code: await interbankService.codeStatus(req.user.id, transfer.id),
    demoCode: demoCodeFor(req, transfer.id)
  });
}

/** Подтверждение кодом. Перевод встаёт в очередь клиринга. */
export async function confirm(req, res) {
  const id = idOf(req);
  await interbankService.confirm(req.user.id, id, req.body.code);
  clearDemoCode(req, id);
  res.json({
    status: 'ok',
    message: 'Перевод принят. Он будет отправлен в банк получателя при закрытии операционного дня.'
  });
}

/** Отмена до отправки, холд снимается. */
export async function cancel(req, res) {
  const id = idOf(req);
  await interbankService.cancel(req.user.id, id);
  clearDemoCode(req, id);
  res.json({ status: 'ok', message: 'Перевод отменён, деньги разблокированы' });
}
