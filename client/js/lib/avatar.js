// Аватар пользователя - инициалы на цветном круге, цвет выбирается по логину и не меняется между страницами.
// В разметке - <span data-attr="class:avatar.cls" aria-hidden="true" data-text="avatar.initials"></span>

/** Номер оттенка 0-5 по логину. */
export function avatarTone(login) {
  let h = 0;
  for (const ch of String(login)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 6;
}

/** Инициалы - из фамилии и имени, иначе первые буквы логина. */
export function initials(login, lastName, firstName) {
  return (lastName ? lastName[0] + (firstName || '')[0] : String(login).slice(0, 2)).toUpperCase();
}

/**
 * Классы и инициалы аватара.
 * @param {{login:string, lastName?:string, firstName?:string, size?:''|'sm'|'xl'}} p
 */
export function avatarOf({ login, lastName = '', firstName = '', size = '' }) {
  return {
    cls: `avatar avatar--${avatarTone(login)}${size ? ` avatar--${size}` : ''}`,
    initials: initials(login, lastName, firstName)
  };
}
