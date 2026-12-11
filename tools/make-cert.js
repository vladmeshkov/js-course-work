// Учебные сертификаты для HTTPS - свой центр сертификации (certs/ca.crt) и сертификат сервера (certs/server.crt),
// подписанный им. Сертификаты собираются средствами Node.js (ASN.1 DER), OpenSSL не нужен.
// Использование - npm run cert [-- имя-или-IP ...]. По умолчанию сертификат выдаётся на localhost, 127.0.0.1 и ::1.
// Центр сертификации создаётся один раз и при повторном запуске сохраняется, чтобы не устанавливать его в Windows заново.
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'certs');

// кодирование DER - тег, длина, содержимое
const len = (n) => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
/** Кодирование DER - тег, длина, содержимое. */
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p) => tlv(0x30, ...p);
const set = (...p) => tlv(0x31, ...p);
const ctx = (n, ...p) => tlv(0xa0 + n, ...p);
// INTEGER - без лишних ведущих нулей, всегда положительное
const int = (buf) => {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0 && !(buf[i + 1] & 0x80)) i++;
  const v = buf.subarray(i);
  return tlv(0x02, v[0] & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
};
const bool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (buf) => tlv(0x04, buf);
const bits = (buf, unused = 0) => tlv(0x03, Buffer.from([unused]), buf);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const NULL = Buffer.from([0x05, 0x00]);
/** Идентификатор объекта (OID) в DER. */
function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number);
  const out = [40 * a + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}
// UTCTime до 2050 года, дальше GeneralizedTime (RFC 5280)
function time(d) {
  const iso = d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(iso.slice(2) + 'Z')) : tlv(0x18, Buffer.from(iso + 'Z'));
}
/** Имя владельца сертификата - страна, организация, имя. */
const name = (cn) =>
  seq(
    set(seq(oid('2.5.4.6'), tlv(0x13, Buffer.from('BY')))),
    set(seq(oid('2.5.4.10'), utf8('ТалерБанк, учебный проект'))),
    set(seq(oid('2.5.4.3'), utf8(cn)))
  );
const ext = (id, critical, value) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const SHA256_RSA = seq(oid('1.2.840.113549.1.1.11'), NULL);

/** Идентификатор ключа - SHA-1 от открытого ключа (RFC 5280 допускает любой способ, лишь бы одинаковый). */
const keyId = (publicKey) =>
  crypto
    .createHash('sha1')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest();

/** Сертификат X.509 v3 в DER - тело (TBSCertificate по RFC 5280), алгоритм и подпись ключом издателя. */
function certificate({ subject, issuer, publicKey, signKey, issuerKeyId, days, ca, altNames = [] }) {
  // начало действия на минуту раньше - часы клиента могут немного отставать
  const now = new Date(Date.now() - 60 * 1000);
  const until = new Date(now.getTime() + days * 86400 * 1000);
  const ownId = keyId(publicKey);
  const extensions = [
    // basicConstraints - центр сертификации или нет
    ext('2.5.29.19', true, ca ? seq(bool(true)) : seq()),
    // keyCertSign + cRLSign для центра, digitalSignature + keyEncipherment для сервера
    ext('2.5.29.15', true, ca ? bits(Buffer.from([0x06]), 1) : bits(Buffer.from([0xa0]), 5)),
    // идентификаторы своего ключа и ключа издателя - по ним браузер строит цепочку до центра
    ext('2.5.29.14', false, octets(ownId)),
    ext('2.5.29.35', false, seq(tlv(0x80, issuerKeyId)))
  ];
  if (!ca) {
    // extKeyUsage serverAuth - сертификат только для сервера TLS
    extensions.push(ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))));
    // subjectAltName - браузер сверяет адрес сайта именно с этим списком, а не с CN
    const alt = altNames.map((n) =>
      net.isIP(n)
        ? tlv(0x87, net.isIPv4(n) ? Buffer.from(n.split('.').map(Number)) : ipv6(n))
        : tlv(0x82, Buffer.from(n, 'ascii'))
    );
    extensions.push(ext('2.5.29.17', false, seq(...alt)));
  }
  const tbs = seq(
    // версия v3 записывается числом 2
    ctx(0, int(Buffer.from([2]))),
    int(crypto.randomBytes(16)),
    SHA256_RSA,
    name(issuer),
    seq(time(now), time(until)),
    name(subject),
    publicKey.export({ type: 'spki', format: 'der' }),
    ctx(3, seq(...extensions))
  );
  const signature = crypto.sign('sha256', tbs, signKey);
  return seq(tbs, SHA256_RSA, bits(signature));
}

/** Адрес IPv6 в 16 байт, сокращение :: раскрывается нулями. */
function ipv6(text) {
  const [head, tail = ''] = text.split('::');
  const part = (s) => (s ? s.split(':').map((h) => parseInt(h, 16)) : []);
  const h = part(head);
  const t = part(tail);
  const words = [...h, ...Array(8 - h.length - t.length).fill(0), ...t];
  return Buffer.from(words.flatMap((w) => [w >> 8, w & 0xff]));
}

/** Ключ или сертификат в текстовом виде PEM. */
const pem = (label, der) =>
  `-----BEGIN ${label}-----\n${der
    .toString('base64')
    .match(/.{1,64}/g)
    .join('\n')}\n-----END ${label}-----\n`;

mkdirSync(dir, { recursive: true });
const caCrtPath = path.join(dir, 'ca.crt');
const caKeyPath = path.join(dir, 'ca.key');

let caKey;
let caCert;
if (existsSync(caCrtPath) && existsSync(caKeyPath)) {
  caKey = crypto.createPrivateKey(readFileSync(caKeyPath));
  caCert = new crypto.X509Certificate(readFileSync(caCrtPath));
  console.log('Центр сертификации уже есть: certs/ca.crt');
} else {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  caKey = pair.privateKey;
  const der = certificate({
    subject: 'ТалерБанк, учебный центр сертификации',
    issuer: 'ТалерБанк, учебный центр сертификации',
    publicKey: pair.publicKey,
    signKey: caKey,
    issuerKeyId: keyId(pair.publicKey),
    days: 3650,
    ca: true
  });
  writeFileSync(caCrtPath, pem('CERTIFICATE', der));
  writeFileSync(caKeyPath, caKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  caCert = new crypto.X509Certificate(readFileSync(caCrtPath));
  console.log(
    'Создан центр сертификации: certs/ca.crt (добавьте его в доверенные корневые центры, иначе браузер покажет предупреждение)'
  );
}

const altNames = [...new Set(['localhost', '127.0.0.1', '::1', ...process.argv.slice(2)])];
const server = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = certificate({
  subject: altNames[0],
  issuer: 'ТалерБанк, учебный центр сертификации',
  publicKey: server.publicKey,
  signKey: caKey,
  issuerKeyId: keyId(caCert.publicKey),
  // браузеры не принимают сертификаты сервера сроком больше 398 дней
  days: 397,
  ca: false,
  altNames
});
writeFileSync(path.join(dir, 'server.crt'), pem('CERTIFICATE', der));
writeFileSync(path.join(dir, 'server.key'), server.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
  mode: 0o600
});
const check = new crypto.X509Certificate(readFileSync(path.join(dir, 'server.crt')));
if (!check.verify(caCert.publicKey)) throw new Error('Подпись сертификата сервера не прошла проверку');
console.log(`Сертификат сервера: certs/server.crt (${altNames.join(', ')}), действует до ${check.validTo}`);

// .env - включаем HTTPS и меняем адрес сайта
const envPath = path.join(root, '.env');
if (existsSync(envPath)) {
  let text = readFileSync(envPath, 'utf8');
  // заменяет строку в .env или дописывает новую
  const put = (key, value) => {
    const line = `${key}=${value}`;
    text = new RegExp(`^${key}=.*$`, 'm').test(text)
      ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line)
      : `${text.trimEnd()}\n${line}\n`;
  };
  put('TLS_CERT', 'certs/server.crt');
  put('TLS_KEY', 'certs/server.key');
  text = text.replace(/^PUBLIC_URL=http:\/\//m, 'PUBLIC_URL=https://');
  writeFileSync(envPath, text);
  console.log('В .env включён HTTPS (TLS_CERT, TLS_KEY). Перезапустите сервер: npm start');
}
