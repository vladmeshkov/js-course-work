import { query, withTransaction } from '../../db/pool.js';
import { BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import * as settingsModel from '../settings/settings.model.js';
import * as clientModel from '../clients/client.model.js';
// Модели переводов берём напрямую, а не через их сервисы - сервисы переводов сами зовут антифрод,
// и встречный импорт замкнул бы круг. Сами переводы антифрод не меняет, только читает их историю.
import * as transferModel from '../transfers/transfer.model.js';
import * as interbankModel from '../transfers/interbank.model.js';
import * as fraudModel from './fraud.model.js';
import * as auditService from '../audit/audit.service.js';

// Антифрод. Каждое сработавшее правило добавляет баллы риска, и по сумме баллов решаем:
//   мало баллов              - пропускаем;
//   от порога подтверждения  - просим код;
//   от порога проверки       - задерживаем перевод до решения специалиста по финансовому мониторингу.
// Пороги и суммы лежат в настройках (ключи fraud.*), их меняет администратор.
// Отдельно отмечаем операции особого контроля - крупные суммы по Закону № 165-З.

const FRAUD_KEYS = [
  'large_amount',
  'new_recipient_amount',
  'velocity_minutes',
  'velocity_count',
  'new_client_amount',
  'score_review',
  'score_confirm',
  'special_control'
];

/** Баллы риска по правилам; сумма баллов сравнивается с порогами из настроек (fraud.*). */
const RISK_POINTS = { large_amount: 40, new_recipient: 30, velocity: 30, new_client: 20 };
/** Клиент считается новым столько дней после регистрации. */
const NEW_CLIENT_DAYS = 3;

/**
 * Общие правила риска перевода - крупная сумма, новый получатель, частые переводы, новый клиент.
 * Сумма баллов сравнивается с порогами из настроек.
 * @param {{amountByn:number, clientId:number}} ctx
 * @param {{isKnownRecipient:() => Promise<boolean>, recentCount:(minutes:number) => Promise<number>}} history
 * @returns {Promise<{score:number, reasons:Array<{rule:string, points:number, text:string}>, decision:'allow'|'confirm'|'review', special:boolean}>}
 */
async function assess(ctx, history, db) {
  const cfg = await settingsModel.getNumbers(
    FRAUD_KEYS.map((k) => `fraud.${k}`),
    db
  );
  const s = (key) => cfg[key];
  const reasons = [];
  // каждое сработавшее правило добавляет баллы и причину
  const add = (rule, points, text) => reasons.push({ rule, points, text });

  if (ctx.amountByn >= s('fraud.large_amount')) add('large_amount', RISK_POINTS.large_amount, 'Крупная сумма перевода');

  if (ctx.amountByn >= s('fraud.new_recipient_amount') && !(await history.isKnownRecipient())) {
    add('new_recipient', RISK_POINTS.new_recipient, 'Первый перевод этому получателю на значительную сумму');
  }

  const minutes = s('fraud.velocity_minutes');
  // Текущего перевода в базе ещё нет, поэтому прибавляем его сами (+1).
  if ((await history.recentCount(minutes)) + 1 >= s('fraud.velocity_count'))
    add('velocity', RISK_POINTS.velocity, `Много переводов за ${minutes} минут`);

  if (
    ctx.amountByn >= s('fraud.new_client_amount') &&
    (await clientModel.isRegisteredWithin(ctx.clientId, NEW_CLIENT_DAYS, db))
  ) {
    add('new_client', RISK_POINTS.new_client, 'Крупный перевод в первые дни после регистрации');
  }

  const score = reasons.reduce((sum, r) => sum + r.points, 0);
  let decision = 'allow';
  if (score >= s('fraud.score_review')) decision = 'review';
  else if (score >= s('fraud.score_confirm')) decision = 'confirm';
  return { score, reasons, decision, special: ctx.amountByn >= s('fraud.special_control') };
}

/**
 * Риск перевода другому клиенту банка.
 * @param {{userId:number, clientId:number, toAccountId:number, amountByn:number}} ctx
 */
export function evaluate(ctx, db = { query }) {
  return assess(
    ctx,
    {
      isKnownRecipient: () => transferModel.hasConfirmedTo(ctx.userId, ctx.toAccountId, db),
      recentCount: (minutes) => transferModel.countRecent(ctx.userId, minutes, db)
    },
    db
  );
}

/**
 * Риск перевода в другой банк. Новый получатель - IBAN, на который клиент ещё не отправлял платежей.
 * Частоту считаем по всем переводам другим людям - и внутри банка, и в другие банки.
 * @param {{userId:number, clientId:number, counterpartyIban:string, amountByn:number}} ctx
 */
export function evaluateInterbank(ctx, db = { query }) {
  return assess(
    ctx,
    {
      isKnownRecipient: () => interbankModel.hasSentTo(ctx.userId, ctx.counterpartyIban, db),
      recentCount: async (minutes) =>
        (await transferModel.countRecent(ctx.userId, minutes, db)) +
        (await interbankModel.countRecent(ctx.userId, minutes, db))
    },
    db
  );
}

/**
 * Как записать случай. Задержанный перевод попадает в очередь специалиста (open).
 * Остальные случаи только сохраняются (auto). Пропущенный перевод попадает сюда,
 * только если это операция особого контроля, поэтому его решение - special.
 */
const caseRecord = (risk) => ({
  ...risk,
  decision: risk.decision === 'allow' ? 'special' : risk.decision,
  status: risk.decision === 'review' ? 'open' : 'auto'
});

/** Записывает случай по переводу клиенту банка. */
export const recordCase = (db, intent, risk) =>
  fraudModel.insertCase(
    db,
    { intentId: intent.id, userId: intent.user_id, amountByn: intent.amount_byn },
    caseRecord(risk)
  );

/** Записывает случай по переводу в другой банк. */
export const recordInterbankCase = (db, transfer, risk) =>
  fraudModel.insertCase(
    db,
    { interbankId: transfer.id, userId: transfer.user_id, amountByn: transfer.amount },
    caseRecord(risk)
  );

export const queue = () => fraudModel.listOpen();
export async function findCase(id) {
  const fraudCase = await fraudModel.findCase(id);
  if (!fraudCase) throw new NotFoundError('Случай не найден');
  return fraudCase;
}

/** Отчёт по операциям особого контроля. */
export const specialControlReport = (limit) => fraudModel.listSpecialControl(limit);

/**
 * Решение специалиста по задержанному переводу. Всё решение идёт одной транзакцией:
 * случай блокируется (параллельные «одобрить» и «отклонить» обрабатываются по очереди).
 * Что сделать с самим переводом, решает модуль переводов - он передаёт функцию resolve.
 * Так антифрод не знает, как устроены переводы внутри банка и в другие банки.
 * @param {(db:{query:Function}, fraudCase:object, decision:{approve:boolean, comment:string}) => Promise<void>} resolve
 */
export async function review(officerId, caseId, { approve, comment }, resolve) {
  const text = String(comment ?? '').trim();
  await withTransaction(async (db) => {
    const fraudCase = await fraudModel.lockCase(db, caseId);
    if (!fraudCase) throw new NotFoundError('Случай не найден');
    if (fraudCase.status !== 'open') throw new BusinessError('Случай уже рассмотрен');
    if (!approve && !text) throw new ValidationError({ comment: 'Укажите причину отказа' });

    await resolve(db, fraudCase, { approve, comment: text });
    await fraudModel.closeCase(db, caseId, {
      status: approve ? 'approved' : 'rejected',
      officerId,
      comment: text.slice(0, 300) || null
    });
    await auditService.log(
      { userId: officerId, action: approve ? 'fraud.approve' : 'fraud.reject', entity: 'fraud_case', entityId: caseId },
      db
    );
  });
}
