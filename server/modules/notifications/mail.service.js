import { query } from '../../db/pool.js';
import { config } from '../../config/index.js';
import { fileURLToPath } from 'node:url';
import { AppError, BusinessError } from '../../shared/errors.js';
import * as mailModel from './mail.model.js';

// Почта вместо SMS.
// Если в .env задан SMTP_HOST, коды подтверждения уходят письмом сразу, а уведомления - через очередь mail_outbox.
// Письмо попадает в очередь в той же транзакции, что и само событие. Откатилась операция -> не уйдёт и письмо.
// Без SMTP_HOST работает учебный режим - код показывается прямо на странице, письма не отправляются.

const MAX_ATTEMPTS = 5;
/** Пауза перед повтором после 1-й, 2-й, ... неудачной попытки, минуты - сбой SMTP не забивает очередь. */
const RETRY_MINUTES = [1, 5, 15, 60];
let transport = null;

export const enabled = () => Boolean(transport || config.mail.host);

/** Библиотека nodemailer подключается только при включённой почте, поэтому без SMTP_HOST она серверу не нужна. */
async function getTransport() {
  if (!transport) {
    const { default: nodemailer } = await import('nodemailer');
    transport = nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000
    });
  }
  return transport;
}

/** Проверяет подключение и вход на SMTP-сервер. Бросает ошибку с причиной, если сервер недоступен или пароль неверный. */
export async function verify() {
  await (await getTransport()).verify();
}

/** Адрес для показа клиенту - a***@mail.by */
export function maskEmail(email) {
  const [name, domain] = String(email).split('@');
  return `${name.slice(0, 1)}***@${domain}`;
}

// В текст письма попадает ввод людей (например, причина отказа), поэтому HTML экранируем.
const escapeHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const EMBLEM = fileURLToPath(new URL('../../../client/img/emblem.png', import.meta.url));

// Вёрстка письма таблицами и встроенными стилями - почтовые программы не понимают внешних таблиц стилей.
// Эмблема вложена в само письмо (cid), поэтому видна, даже если картинки из интернета отключены.
function letter({ title, text, code }) {
  const codeBlock = code
    ? `<tr><td style="padding:8px 32px 24px"><div style="background:#FDF1EA;border-radius:14px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#151A21">${escapeHtml(code)}</div></td></tr>`
    : '';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#F3F1EE;font-family:Arial,Helvetica,sans-serif;color:#151A21">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F1EE;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:20px">
<tr><td style="padding:24px 32px 8px"><img src="cid:emblem" width="36" height="36" alt="" style="vertical-align:middle">
<span style="font-size:22px;font-weight:700;vertical-align:middle;margin-left:8px">Талер<span style="color:#7A8088">Банк</span></span></td></tr>
<tr><td style="padding:12px 32px 4px;font-size:20px;font-weight:700">${escapeHtml(title)}</td></tr>
<tr><td style="padding:4px 32px 12px;font-size:16px;line-height:1.5;white-space:pre-line">${escapeHtml(text)}</td></tr>
${codeBlock}
<tr><td style="padding:16px 32px 24px;font-size:13px;line-height:1.5;color:#6D7581;border-top:1px solid #EEE9E4">
Банк никогда не просит назвать код или пароль по телефону. Если это были не вы, смените пароль в разделе «Безопасность».<br>
Письмо отправлено автоматически, отвечать на него не нужно.</td></tr>
</table></td></tr></table></body></html>`;
}

/** Отправка одного письма через SMTP. */
async function deliver({ to, subject, body, code }) {
  await (
    await getTransport()
  ).sendMail({
    from: config.mail.from,
    to,
    subject,
    text: `${subject}\n\n${body}${code ? `\n\nКод: ${code}` : ''}\n\nТалерБанк`,
    html: letter({ title: subject, text: body, code }),
    attachments: [{ filename: 'emblem.png', path: EMBLEM, cid: 'emblem' }]
  });
}

/** Тестовое письмо с примером кода (команда npm run mail:test). */
export async function sendTest(to) {
  await deliver({
    to,
    subject: 'Проверка почты ТалерБанка',
    body: 'Почта настроена: так клиенты будут получать коды подтверждения и уведомления.',
    code: '123456'
  });
}

/** Адрес электронной почты клиента по пользователю. */
export const emailOf = (userId, db) => mailModel.emailOf(userId, {}, db);

/**
 * Отправляет код подтверждения письмом немедленно (код нужен сразу).
 * required - код можно получить только письмом (почта настроена) - вместо null бросается понятная клиенту ошибка.
 * @returns {Promise<string | null>} замаскированный адрес или null, если письмо не отправлено
 */
export async function sendCode(userId, code, label, { required = false } = {}) {
  // Без обязательной почты (учебный режим) молча возвращаем null - код покажет страница.
  const fail = (error) => {
    if (required) throw error;
    return null;
  };
  if (!enabled()) {
    return fail(new AppError('Отправка кодов временно недоступна. Обратитесь в банк.', 503, 'mail_disabled'));
  }
  const email = await emailOf(userId);
  if (!email) {
    return fail(
      new BusinessError(
        'Код подтверждения приходит на электронную почту. Укажите адрес в личном кабинете и повторите операцию.',
        'no_email'
      )
    );
  }
  try {
    await deliver({
      to: email,
      subject: `Код подтверждения ${code}`,
      body: `Код для ${label}. Он действует 5 минут. Никому его не сообщайте, даже сотрудникам банка.`,
      code
    });
    return maskEmail(email);
  } catch (error) {
    console.error('Не удалось отправить код на почту:', error.message);
    return fail(new AppError('Не удалось отправить письмо с кодом. Повторите через минуту.', 502, 'mail_failed'));
  }
}

/** Ставит письмо-уведомление в очередь (вызывается из notify в транзакции события). */
export async function enqueue(userId, { title, body }, db = { query }) {
  if (!enabled() || !userId) return;
  const to = await mailModel.emailOf(userId, { onlySubscribed: true }, db);
  if (to) await mailModel.enqueue(db, { userId, to, subject: title, body: body || title });
}

// Идёт ли сейчас рассылка - медленный SMTP не должен получить одни и те же письма от двух запусков таймера.
let processing = false;

/**
 * Отправляет накопившиеся письма. Неудачные повторяются с растущей паузой.
 * После MAX_ATTEMPTS попыток письмо помечается как неотправленное.
 */
export async function processOutbox(limit = 20) {
  if (!enabled()) return { sent: 0, failed: 0 };
  if (processing) return { sent: 0, failed: 0 };
  processing = true;
  try {
    return await sendBatch(limit);
  } finally {
    processing = false;
  }
}

/** Отправляет пачку писем из очереди. Ошибочные откладываются на потом. */
async function sendBatch(limit) {
  const rows = await mailModel.listPending(limit);
  let sent = 0;
  let failed = 0;
  for (const m of rows) {
    try {
      await deliver({ to: m.to_email, subject: m.subject, body: m.body });
      await mailModel.markSent(m.id);
      sent += 1;
    } catch (error) {
      const dead = m.attempts + 1 >= MAX_ATTEMPTS;
      const retryMinutes = RETRY_MINUTES[Math.min(m.attempts, RETRY_MINUTES.length - 1)];
      await mailModel.markFailed(m.id, error.message, { dead, retryMinutes });
      failed += 1;
    }
  }
  return { sent, failed };
}

/** Периодическая отправка очереди. Возвращает true, если почта настроена и рассылка запущена. */
export function scheduleOutbox(intervalSeconds = 15) {
  if (!enabled()) return false;
  const timer = setInterval(
    () => processOutbox().catch((e) => console.error('Очередь почты:', e.message)),
    intervalSeconds * 1000
  );
  timer.unref();
  return true;
}
