// Решение специалиста мониторинга по переводу, который антифрод задержал на проверку.
// Случай антифрода проверяет и закрывает fraud.service, а здесь - что происходит с самим переводом:
// при одобрении перевод внутри банка проводится, а перевод в другой банк встаёт в очередь клиринга;
// при отказе резерв (холд) снимается, и деньги снова доступны клиенту.

import { BusinessError } from '../../shared/errors.js';
import * as holdModel from '../ledger/hold.model.js';
import * as fraudService from '../fraud/fraud.service.js';
import { notify } from '../notifications/notification.service.js';
import * as transferModel from './transfer.model.js';
import * as interbankModel from './interbank.model.js';
import { executeIntentIn } from './transfer.service.js';

/** Решение по задержанному переводу, approve - провести, reject - отклонить с причиной. */
export function reviewHeldTransfer(officerId, caseId, decision) {
  return fraudService.review(officerId, caseId, decision, (db, fraudCase, d) =>
    fraudCase.interbank_id ? resolveInterbank(db, fraudCase, d) : resolveInternal(db, fraudCase, d)
  );
}

/** Перевод внутри банка - при одобрении проводится в той же транзакции, при отказе снимается холд. */
async function resolveInternal(db, fraudCase, { approve, comment }) {
  if (!(await transferModel.transitionFromReview(db, fraudCase.intent_id, approve ? 'new' : 'rejected')))
    throw new BusinessError('Перевод уже обработан');
  // Холд закрываем до проведения - иначе проверка остатка вычла бы эту сумму дважды,
  // как резерв и как само списание. При одобрении холд исполнен, при отказе снят.
  await holdModel.closeForIntent(db, fraudCase.intent_id, approve ? 'captured' : 'released');
  if (approve) {
    // Если денег уже не хватает, проведение бросит ошибку и вся транзакция откатится.
    await executeIntentIn(db, fraudCase.user_id, fraudCase.intent_id);
    return;
  }
  await notify(
    fraudCase.user_id,
    {
      type: 'transfer',
      title: 'Перевод отклонён',
      body: `Банк не провёл перевод. Причина: ${comment}. Деньги разблокированы.`,
      link: '/accounts'
    },
    db
  );
}

/** Перевод в другой банк - одобрение ставит платёж в очередь клиринга, отказ снимает резерв. */
async function resolveInterbank(db, fraudCase, { approve, comment }) {
  const t = await interbankModel.lock(db, fraudCase.interbank_id);
  if (!t || t.status !== 'review') throw new BusinessError('Перевод уже обработан');
  if (approve) {
    await interbankModel.setStatus(db, t.id, 'queued');
    await notify(
      t.user_id,
      {
        type: 'transfer',
        title: 'Перевод в другой банк одобрен',
        body: 'Проверка пройдена. Платёж отправится при закрытии операционного дня.',
        link: '/transfers/interbank'
      },
      db
    );
    return;
  }
  if (t.hold_id) await holdModel.close(db, t.hold_id, 'released');
  await interbankModel.markRejected(db, t.id, comment);
  await notify(
    t.user_id,
    {
      type: 'transfer',
      title: 'Перевод отклонён',
      body: `Банк не провёл перевод. Причина: ${comment}. Деньги разблокированы.`,
      link: '/transfers/interbank'
    },
    db
  );
}
