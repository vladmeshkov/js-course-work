import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { config } from '../../config/index.js';
import { AppError, BusinessError, NotFoundError, ValidationError } from '../../shared/errors.js';
import * as backupModel from './backup.model.js';
import * as auditService from '../audit/audit.service.js';
import { isLocalDb } from '../../db/security.js';

const run = promisify(execFile);

// Резервное копирование базы.
// Копию делает утилита mysqldump (SQL-скрипт со схемой, триггерами и данными), и мы сразу шифруем её AES-256-GCM
// тем же ключом DATA_KEY, что и персональные данные - без ключа файл копии бесполезен.
// Файл копии - 12 байт IV, затем шифртекст, в конце 16 байт тега, по которому видно, что файл не испорчен.
// Восстанавливает клиент mysql. Сессии в копию не входят, поэтому после восстановления все входят заново.
// Журнал аудита не теряется - записи, сделанные после создания копии, переносятся в восстановленный журнал.

const EXT = '.sql.enc';

// Что попадает в дамп - всё, кроме сессий, в одной согласованной транзакции, вместе с триггерами и процедурами.
const DUMP_OPTIONS = [
  '--single-transaction',
  '--routines',
  '--triggers',
  '--no-tablespaces',
  '--set-gtid-purged=OFF',
  '--default-character-set=utf8mb4'
];

/** Понятная ошибка, когда утилиты MySQL нет на компьютере. */
const missingTool = (name) =>
  new BusinessError(
    `Не найдена программа ${name}. Добавьте каталог bin установленного MySQL в PATH или задайте MYSQL_BIN_DIR в .env`
  );

// Установщик MySQL для Windows не добавляет свой каталог bin в PATH. Поэтому, если MYSQL_BIN_DIR не задан,
// ищем самую новую версию в стандартном месте установки, например C:\Program Files\MySQL\MySQL Server 8.4\bin.
function windowsBinDir() {
  const root = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'MySQL');
  if (!fs.existsSync(root)) return '';
  const servers = fs.readdirSync(root).filter((d) => d.startsWith('MySQL Server'));
  const newest = servers.sort((x, y) => x.localeCompare(y, 'en', { numeric: true })).at(-1);
  return newest ? path.join(root, newest, 'bin') : '';
}

let binDir;
/** Полный путь к утилите MySQL, если её нет в PATH. */
function tool(name) {
  binDir ??= config.backup.mysqlBinDir || (process.platform === 'win32' ? windowsBinDir() : '');
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  return binDir ? path.join(binDir, exe) : exe;
}

/** Параметры подключения для утилит MySQL - пароль передаётся через окружение, а не в командной строке. */
function connection() {
  const url = new URL(config.databaseUrl);
  const args = ['--host', url.hostname, '--port', url.port || '3306', '--user', decodeURIComponent(url.username)];
  // то же, что authOptions для сервера - после перезапуска MySQL утилитам нужен его открытый ключ
  if (isLocalDb(config.databaseUrl)) args.push('--get-server-public-key');
  return {
    args,
    database: url.pathname.slice(1),
    env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) }
  };
}

/** Запускает утилиту MySQL. Если её нет, говорит понятно, что установить. */
async function runTool(name, args, env) {
  try {
    await run(tool(name), args, { env, maxBuffer: 1024 * 1024 * 20 });
  } catch (error) {
    if (error.code === 'ENOENT') throw missingTool(name);
    const reason = String(error.stderr || error.message).trim();
    throw new BusinessError(`Ошибка ${name}: ${reason.slice(0, 300)}`);
  }
}

/** Применяет SQL-файл клиентом mysql (файл подаётся на стандартный ввод). */
function runSqlFile(args, env, file) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool('mysql'), args, { env, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => reject(error.code === 'ENOENT' ? missingTool('mysql') : error));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new BusinessError(`Ошибка mysql: ${stderr.trim().slice(0, 300)}`));
    });
    // Если mysql завершился с ошибкой, не дочитав файл, запись в его вход даёт EPIPE.
    // Её не пробрасываем - причину из stderr сообщит обработчик close.
    child.stdin.on('error', () => {});
    fs.createReadStream(file).on('error', reject).pipe(child.stdin);
  });
}

/** Шифрует файл потоком, чтобы большой дамп не читать в память целиком. */
async function encryptFile(source, target) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.dataKey, iv);
  const out = fs.createWriteStream(target);
  out.write(iv);
  await pipeline(fs.createReadStream(source), cipher, out, { end: false });
  out.write(cipher.getAuthTag());
  await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
}

/** Расшифровывает копию. Если ключ другой или файл испорчен, тег не сойдётся и будет понятная ошибка. */
async function decryptFile(source, target) {
  const { size } = await stat(source);
  if (size < 28) throw new BusinessError('Файл копии повреждён');
  const iv = Buffer.alloc(12);
  const tag = Buffer.alloc(16);
  const handle = await open(source, 'r');
  try {
    await handle.read(iv, 0, 12, 0);
    await handle.read(tag, 0, 16, size - 16);
  } finally {
    await handle.close();
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.dataKey, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(source, { start: 12, end: size - 17 }), decipher, fs.createWriteStream(target));
  } catch {
    throw new BusinessError('Не удалось расшифровать копию: файл повреждён или создан с другим ключом DATA_KEY');
  }
}

const dir = () => path.resolve(config.backup.dir);

/** Временный файл с незашифрованным дампом - создаётся с правами только для владельца процесса. */
async function privateTempFile() {
  const file = path.join(os.tmpdir(), `talerbank-${crypto.randomUUID()}.sql`);
  await writeFile(file, '', { mode: 0o600 });
  return file;
}

/** Создаёт зашифрованную копию базы данных. @returns {Promise<{name:string, size:number}>} */
export async function createBackup(userId = null) {
  await mkdir(dir(), { recursive: true });
  // Имя с миллисекундами - две копии подряд (кнопка и расписание) не перезапишут друг друга.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const name = `talerbank-${stamp}${EXT}`;
  const tmp = await privateTempFile();
  const { args, database, env } = connection();
  try {
    await runTool(
      'mysqldump',
      [...args, `--ignore-table=${database}.sessions`, ...DUMP_OPTIONS, '--result-file', tmp, database],
      env
    );
    await encryptFile(tmp, path.join(dir(), name));
  } finally {
    await rm(tmp, { force: true });
  }
  await pruneBackups();
  await auditService.log({ userId, action: 'backup.create', entity: 'backup', entityId: name });
  return { name, size: (await stat(path.join(dir(), name))).size };
}

/** Список копий, новые сверху. */
export async function listBackups() {
  let names;
  try {
    names = (await readdir(dir())).filter((n) => n.endsWith(EXT));
  } catch {
    return [];
  }
  const items = await Promise.all(
    names.map(async (name) => {
      const s = await stat(path.join(dir(), name));
      return { name, size: s.size, createdAt: s.mtime };
    })
  );
  return items.sort((a, b) => b.name.localeCompare(a.name));
}

/** Оставляет только последние N копий. */
async function pruneBackups() {
  const all = await listBackups();
  for (const old of all.slice(config.backup.keep)) await rm(path.join(dir(), old.name), { force: true });
}

/** Имя файла только нашего вида - так через имя нельзя добраться до чужих файлов (../ и т. п.). */
function safeName(name) {
  if (!/^talerbank-[\dT-]+\.sql\.enc$/.test(String(name))) throw new AppError('Некорректное имя копии', 400);
  return name;
}

/** Слово, которое администратор вводит, чтобы подтвердить восстановление - случайным щелчком базу не заменить. */
const RESTORE_WORD = 'ВОССТАНОВИТЬ';

/** Восстанавливает базу из копии. Текущие данные заменяются данными из копии. */
export async function restoreBackup(userId, name, confirm) {
  if (confirm !== RESTORE_WORD)
    throw new ValidationError({ confirm: `Для восстановления введите слово ${RESTORE_WORD}` });
  const file = path.join(dir(), safeName(name));
  if (!(await stat(file).catch(() => null))) throw new NotFoundError('Копия не найдена');
  const tmp = await privateTempFile();
  const { args, database, env } = connection();
  // Журнал аудита менять нельзя - сохраняем его до восстановления, а потом возвращаем записи, которых нет в копии.
  await backupModel.keepAuditLog();
  try {
    await decryptFile(file, tmp);
    await runSqlFile([...args, '--default-character-set=utf8mb4', database], env, tmp);
    await backupModel.returnNewAuditRecords();
  } finally {
    await rm(tmp, { force: true });
    await backupModel.dropAuditLogCopy();
  }
  // Учётные записи стали такими, как в копии - завершаем все сессии, пусть все войдут заново.
  await backupModel.deleteSessions();
  await auditService.log({ userId, action: 'backup.restore', entity: 'backup', entityId: name });
}

/** Автоматическое копирование по расписанию. Вызывается один раз при запуске сервера. */
export function scheduleBackups(log = console) {
  const hours = config.backup.intervalHours;
  if (!hours || hours <= 0) return null;
  const timer = setInterval(
    () => {
      createBackup()
        .then((b) => log.log(`Резервная копия создана: ${b.name}`))
        .catch((e) => log.error(`Резервное копирование не удалось: ${e.message}`));
    },
    hours * 3600 * 1000
  );
  timer.unref();
  return timer;
}
