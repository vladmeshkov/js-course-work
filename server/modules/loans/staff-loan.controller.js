import { oneOf } from '../../shared/validate.js';
import * as loanService from './loan.service.js';

/** Очередь заявок на ручном рассмотрении. */
export async function queue(req, res) {
  res.json(await loanService.queue());
}

/** Анкета заёмщика и результаты проверок по заявке. */
export async function review(req, res) {
  res.json(await loanService.reviewApplication(Number(req.params.id)));
}

/** Решение по заявке - decision «approve» или «reject» (при отказе нужен комментарий). */
export async function decide(req, res) {
  const decision = oneOf(
    req.body.decision,
    ['approve', 'reject'],
    'decision',
    'Выберите решение: одобрить или отказать'
  );
  await loanService.decide(req.user.id, Number(req.params.id), {
    approve: decision === 'approve',
    comment: req.body.comment
  });
  res.json({ status: 'ok', decision });
}
