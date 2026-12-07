import { oneOf } from '../../shared/validate.js';
import { AppError } from '../../shared/errors.js';
import * as loanService from './loan.service.js';

/** Очередь заявок на ручном рассмотрении. */
export async function queue(req, res) {
  res.json(await loanService.queue());
}

/** Анкета заёмщика и результаты проверок по заявке. */
export async function review(req, res) {
  const review = await loanService.reviewApplication(Number(req.params.id));
  if (!review) throw new AppError('Заявка не найдена', 404);
  res.json(review);
}

/** Решение по заявке: decision «approve» или «reject» (при отказе нужен комментарий). */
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
  res.json({ status: decision === 'approve' ? 'approved' : 'rejected' });
}
