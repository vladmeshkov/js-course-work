import * as otpService from './otp.service.js';

/*
 * Учебный режим без почты - код подтверждения показывается на странице.
 * Уйдёт ли код письмом, решает otpService.deliver. Если нет, этот помощник контроллеров
 * запоминает код в сессии и отдаёт его в ответе (demoCode), чтобы экран подтверждения мог его показать.
 */

/**
 * Отправляет код подтверждения пользователю запроса.
 * @param {import('express').Request} req
 * @param {{ intentId: string | number, code: string, label: string }} input
 * @returns {Promise<{ sentTo: string | null, demoCode: string | null }>}
 */
export async function deliverCode(req, { intentId, code, label }) {
  const { sentTo, demo } = await otpService.deliver(req.user.id, code, label);
  if (!demo) return { sentTo, demoCode: null };
  req.session.demoOtp = { intentId: String(intentId), code };
  return { sentTo: null, demoCode: code };
}

/** Учебный код для заявки, если он был сохранён в сессии при её создании. */
export function demoCodeFor(req, intentId) {
  const demo = req.session.demoOtp;
  return demo && demo.intentId === String(intentId) ? demo.code : null;
}

/** Забывает учебный код заявки (после подтверждения или отмены); коды других операций в сессии не трогает. */
export function clearDemoCode(req, intentId) {
  if (req.session.demoOtp?.intentId === String(intentId)) delete req.session.demoOtp;
}
