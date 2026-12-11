import { oneOf } from '../../shared/validate.js';
import { NotFoundError } from '../../shared/errors.js';
import * as fraudService from './fraud.service.js';
import * as transferService from '../transfers/transfer.service.js';

/** Сколько последних операций особого контроля показывать под очередью. */
const SPECIAL_SHOWN = 30;

/** Очередь задержанных переводов и операции особого контроля. */
export async function queue(req, res) {
  res.json({ cases: await fraudService.queue(), special: await fraudService.specialControlReport(SPECIAL_SHOWN) });
}

export async function show(req, res) {
  const fraudCase = await fraudService.findCase(Number(req.params.id));
  if (!fraudCase) throw new NotFoundError('Случай не найден');
  res.json({ fraudCase });
}

/** Решение по случаю: decision = approve (перевод проводится) или reject (нужен комментарий, деньги разблокируются). */
export async function decide(req, res) {
  const approve =
    oneOf(req.body.decision, ['approve', 'reject'], 'decision', 'Выберите решение: одобрить или отклонить') ===
    'approve';
  await transferService.reviewHeldTransfer(req.user.id, Number(req.params.id), { approve, comment: req.body.comment });
  res.json({
    status: 'ok',
    decision: approve ? 'approve' : 'reject',
    message: approve ? 'Перевод одобрен' : 'Перевод отклонён, деньги разблокированы'
  });
}
