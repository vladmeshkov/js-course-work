/*
 * Номер и CVV новой карты - сервер отдаёт их один раз в ответе на выпуск, а страница карты показывает их
 * один раз. Хранятся только в памяти вкладки, не в сессии и не в localStorage.
 */
let secret = null;

/** @param {{id:number, number:string, cvv:string}} value */
export const keepSecret = (value) => {
  secret = value;
};

/** Возвращает данные для карты id и забывает их. */
export function takeSecret(id) {
  const value = secret?.id === id ? secret : null;
  secret = null;
  return value;
}
