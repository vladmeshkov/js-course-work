// Шифрование персональных данных в базе (паспорт, идентификационный номер) ключом DATA_KEY из .env.
// По копии базы без ключа эти поля не прочитать - в ней только шифртекст.
import crypto from 'node:crypto';
import { config } from '../config/index.js';

/**
 * Шифрует строку AES-256-GCM. Результат - «iv:тег:шифртекст» в base64.
 * @param {string} plain
 */
export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.dataKey, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join(':');
}

/**
 * Расшифровывает строку, полученную из encrypt().
 * @param {string} payload
 */
export function decrypt(payload) {
  const [iv, tag, data] = payload.split(':').map((s) => Buffer.from(s, 'base64'));
  // длина тега задана явно - укороченный тег (слабее проверка подлинности) не принимается
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.dataKey, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * Одинаковый для одинаковых значений хэш - по нему ищут запись и проверяют дубли, не расшифровывая поле.
 * Это HMAC с ключом, а не простой SHA-256 - номера паспортов короткие, и простой хэш легко подобрать перебором.
 */
export function lookupHash(value) {
  return crypto.createHmac('sha256', config.dataKey).update(value).digest('hex');
}

/** Случайный числовой код нужной длины (для OTP). */
export function randomCode(length = 6) {
  return String(crypto.randomInt(0, 10 ** length)).padStart(length, '0');
}
