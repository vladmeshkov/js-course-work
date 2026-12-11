/*
 * Резервные коды 2FA - сервер отдаёт их один раз в ответе на включение защиты, страница «Безопасность»
 * показывает их один раз. Хранятся только в памяти вкладки.
 */
let codes = null;

/** @param {string[]} value */
export const keepCodes = (value) => {
  codes = value;
};

/** Возвращает коды и забывает их. */
export function takeCodes() {
  const value = codes;
  codes = null;
  return value;
}
