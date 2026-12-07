// Массовые демонстрационные данные: база пересоздаётся, банковская дата отводится на DAYS дней назад, затем
// день за днём клиенты получают зарплату, платят картой и за услуги, переводят деньги, открывают вклады и берут
// кредиты, сотрудники разбирают очереди, а закрытие дня начисляет проценты и списывает платежи по кредитам.
// Все операции идут через сервисы приложения, поэтому двойная запись, холды, журнал аудита и уведомления согласованы.
// Использование: npm run db:bulk -- --yes   (все данные текущей базы будут удалены)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const DAYS = 120;
const CLIENTS = 60;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.NODE_ENV === 'production') {
  console.error('db:bulk пересоздаёт базу и не запускается при NODE_ENV=production');
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  console.log('Команда удалит все данные базы из DATABASE_URL и создаст демонстрационные данные за 4 месяца.');
  console.log('Для запуска: npm run db:bulk -- --yes');
  process.exit(0);
}

// 1. пересоздание базы и схема
const url = new URL(process.env.DATABASE_URL);
const dbName = url.pathname.slice(1);
const admin = await mysql.createConnection({
  host: url.hostname,
  port: Number(url.port || 3306),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  multipleStatements: true
});
await admin.query(
  `DROP DATABASE IF EXISTS \`${dbName}\`; CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
);
await admin.end();

const { migrate } = await import('../server/db/migrate.js');
const { pool } = await import('../server/db/pool.js');
await migrate();

const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const today = new Date().toISOString().slice(0, 10);
const start = addDays(today, -DAYS);
await pool.query('UPDATE bank_state SET bank_date = ?', [start]);

// 2. сотрудники, anna и igor, затем сценарий для показа (очереди, кредит Анны и т. д.)
const run = (file) => execFileSync(process.execPath, [path.join(root, file)], { stdio: 'inherit', env: process.env });
run('server/db/seed.js');
run('tools/demo-data.js');

const userModel = await import('../server/modules/auth/user.model.js');
const clientModel = await import('../server/modules/clients/client.model.js');
const accountModel = await import('../server/modules/accounts/account.model.js');
const { register } = await import('../server/modules/auth/auth.service.js');
const { verifyClient, rejectClient } = await import('../server/modules/clients/kyc.service.js');
const { openForUser } = await import('../server/modules/accounts/account.service.js');
const { issueCard, purchase } = await import('../server/modules/cards/card.service.js');
const { openDeposit, closeEarly } = await import('../server/modules/deposits/deposit.service.js');
const loanService = await import('../server/modules/loans/loan.service.js');
const repaymentService = await import('../server/modules/loans/loan-repayment.service.js');
const { pay, createAutopayment } = await import('../server/modules/payments/payment.service.js');
const transferService = await import('../server/modules/transfers/transfer.service.js');
const interbankService = await import('../server/modules/transfers/interbank.service.js');
const { cashOperation } = await import('../server/modules/staff/cash.service.js');
const { advanceDays } = await import('../server/modules/admin/eod.service.js');
const { buildIban } = await import('../server/shared/iban.js');

const rows = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];

// воспроизводимый генератор случайных чисел
let seed = 20261206;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const chance = (p) => rnd() < p;
const money = (fromByn, toByn) => int(fromByn * 100, toByn * 100);

const staff = {
  admin: (await userModel.findByLogin('admin')).id,
  operator: (await userModel.findByLogin('operator')).id,
  credit: (await userModel.findByLogin('credit')).id,
  monitor: (await userModel.findByLogin('monitor')).id
};

// очереди сценария для показа остаются нетронутыми
const keep = {
  loans: new Set((await rows("SELECT id FROM loan_applications WHERE status = 'manual_review'")).map((r) => r.id)),
  fraud: new Set((await rows("SELECT id FROM fraud_cases WHERE status = 'open'")).map((r) => r.id)),
  kyc: new Set((await rows("SELECT id FROM clients WHERE kyc_status = 'submitted'")).map((r) => r.id))
};

// пороги антифрода по частоте и «новому клиенту» считаются по часам сервера, а здесь месяцы проходят за минуты
const fraudKeys = ['fraud.velocity_count', 'fraud.new_client_amount'];
const savedSettings = await rows('SELECT `key`, value FROM settings WHERE `key` IN (?, ?)', fraudKeys);
await pool.query("UPDATE settings SET value = '1000000000' WHERE `key` IN (?, ?)", fraudKeys);

const stats = {};
const failures = {};
async function op(name, fn) {
  try {
    const result = await fn();
    stats[name] = (stats[name] ?? 0) + 1;
    return result;
  } catch (e) {
    const key = `${name}: ${e.message}${e.fields ? ' ' + JSON.stringify(e.fields) : ''}`;
    failures[key] = (failures[key] ?? 0) + 1;
    return null;
  }
}

// справочники
const depositProducts = await rows('SELECT id, name, currency, min_amount, revocable FROM deposit_products');
const loanProducts = await rows('SELECT id, name, min_amount, max_amount, min_term, max_term FROM loan_products');
const providers = await rows('SELECT id, name, requisite_regex, min_amount, max_amount FROM payment_providers');
const providerByName = (name) => providers.find((p) => p.name === name);

/** Реквизит по маске поставщика: \d, классы [A-Z0-9-], литералы и квантификаторы {n} и {n,m}. */
function requisiteFor(regex) {
  const src = regex.replace(/^\^|\$$/g, '');
  let out = '';
  for (let i = 0; i < src.length;) {
    let chars;
    if (src[i] === '\\') {
      chars = src[i + 1] === 'd' ? '0123456789' : src[i + 1];
      i += 2;
    } else if (src[i] === '[') {
      const end = src.indexOf(']', i);
      const body = src.slice(i + 1, end);
      chars = '';
      for (let k = 0; k < body.length; k++) {
        if (body[k + 1] === '-' && body[k + 2]) {
          for (let c = body.charCodeAt(k); c <= body.charCodeAt(k + 2); c++) chars += String.fromCharCode(c);
          k += 2;
        } else chars += body[k];
      }
      chars = chars.replace(/-/g, '') || '0';
      i = end + 1;
    } else {
      chars = src[i];
      i += 1;
    }
    let count = 1;
    const q = /^\{(\d+)(?:,(\d+))?\}/.exec(src.slice(i));
    if (q) {
      count = q[2] ? int(Number(q[1]), Number(q[2])) : Number(q[1]);
      i += q[0].length;
    }
    for (let k = 0; k < count; k++) out += pick([...chars]);
  }
  return out;
}

// анкетные данные
const MALE = [
  ['Ковалёв', 'Андрей', 'Николаевич'],
  ['Новиков', 'Дмитрий', 'Сергеевич'],
  ['Козлов', 'Максим', 'Игоревич'],
  ['Лукашевич', 'Павел', 'Викторович'],
  ['Жук', 'Алексей', 'Петрович'],
  ['Шевчук', 'Артём', 'Андреевич'],
  ['Мельник', 'Евгений', 'Олегович'],
  ['Кравченко', 'Владислав', 'Юрьевич'],
  ['Бондаренко', 'Илья', 'Александрович'],
  ['Ткачук', 'Никита', 'Михайлович'],
  ['Савицкий', 'Роман', 'Геннадьевич'],
  ['Козловский', 'Егор', 'Владимирович'],
  ['Карпович', 'Денис', 'Анатольевич'],
  ['Захаренко', 'Кирилл', 'Валерьевич'],
  ['Гончаров', 'Сергей', 'Иванович'],
  ['Макаревич', 'Антон', 'Леонидович'],
  ['Литвинов', 'Олег', 'Дмитриевич'],
  ['Климович', 'Вадим', 'Степанович'],
  ['Морозов', 'Глеб', 'Аркадьевич'],
  ['Яковлев', 'Тимур', 'Русланович'],
  ['Сидоренко', 'Василий', 'Петрович'],
  ['Пашкевич', 'Станислав', 'Евгеньевич'],
  ['Дубровский', 'Ярослав', 'Константинович'],
  ['Борисевич', 'Георгий', 'Валентинович'],
  ['Григорьев', 'Михаил', 'Фёдорович'],
  ['Романович', 'Виктор', 'Борисович'],
  ['Кузьмич', 'Иван', 'Тимофеевич'],
  ['Лапицкий', 'Фёдор', 'Ильич'],
  ['Шумский', 'Богдан', 'Олегович'],
  ['Адамович', 'Леонид', 'Сергеевич']
];
const FEMALE = [
  ['Ковалёва', 'Екатерина', 'Андреевна'],
  ['Новикова', 'Ольга', 'Викторовна'],
  ['Кравченко', 'Мария', 'Игоревна'],
  ['Лукашевич', 'Анастасия', 'Павловна'],
  ['Жук', 'Татьяна', 'Николаевна'],
  ['Шевчук', 'Дарья', 'Сергеевна'],
  ['Мельник', 'Юлия', 'Олеговна'],
  ['Савицкая', 'Алина', 'Дмитриевна'],
  ['Бондаренко', 'Ксения', 'Юрьевна'],
  ['Ткачук', 'Виктория', 'Михайловна'],
  ['Карпович', 'Елена', 'Анатольевна'],
  ['Захаренко', 'Полина', 'Валерьевна'],
  ['Гончарова', 'Ирина', 'Ивановна'],
  ['Макаревич', 'Светлана', 'Леонидовна'],
  ['Литвинова', 'Наталья', 'Дмитриевна'],
  ['Климович', 'Вероника', 'Степановна'],
  ['Морозова', 'Валерия', 'Аркадьевна'],
  ['Яковлева', 'Софья', 'Руслановна'],
  ['Пашкевич', 'Людмила', 'Евгеньевна'],
  ['Дубровская', 'Кристина', 'Константиновна'],
  ['Борисевич', 'Галина', 'Валентиновна'],
  ['Григорьева', 'Яна', 'Фёдоровна'],
  ['Романович', 'Оксана', 'Борисовна'],
  ['Кузьмич', 'Диана', 'Тимофеевна'],
  ['Лапицкая', 'Марина', 'Ильинична'],
  ['Шумская', 'Евгения', 'Олеговна'],
  ['Адамович', 'Алёна', 'Сергеевна'],
  ['Сидоренко', 'Вера', 'Петровна'],
  ['Гриневич', 'Карина', 'Александровна'],
  ['Мороз', 'Лилия', 'Владимировна']
];
const TRANSLIT = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya'
};
const latin = (s) => [...s.toLowerCase()].map((c) => TRANSLIT[c] ?? c).join('');
const EMPLOYERS = [
  'ООО «Минский тракторный сервис»',
  'ОАО «Гродно Азот»',
  'ЧУП «Евроторг»',
  'ООО «ЭПАМ Системз»',
  'УЗ «10-я городская клиническая больница»',
  'ГУО «Средняя школа № 51 г. Минска»',
  'ОАО «Белшина»',
  'ООО «Софтклуб»',
  'РУП «Белпочта»',
  'ОАО «Савушкин продукт»'
];
const SHOPS = [
  ['Евроопт, Минск', false, 800, 9000],
  ['Гиппо, Минск', false, 1500, 12000],
  ['Соседи, Минск', false, 600, 6000],
  ['Санта, Гродно', false, 700, 7000],
  ['Белмаркет', false, 900, 8000],
  ['Аптека Здоровье', false, 500, 4500],
  ['АЗС Белоруснефть', false, 3000, 9000],
  ['Кафе Васильки', false, 1200, 5000],
  ['Wildberries', true, 1500, 15000],
  ['Ozon', true, 1200, 12000],
  ['Kufar Доставка', true, 900, 4000],
  ['Яндекс Go', true, 400, 2500],
  ['Кинотеатр Silver Screen', false, 1200, 4000],
  ['21vek.by', true, 3000, 30000],
  ['Мила', false, 700, 6000],
  ['Спортмастер', false, 4000, 20000]
];
const BILLS = [
  'Энергосбыт',
  'Горводоканал',
  'Мобильный оператор «Синий»',
  ...providers.map((p) => p.name).filter((n) => /МТС|A1|life|Интернет|Белтелеком|ЖКУ|Газ|газ/i.test(n))
].filter((name, i, all) => providerByName(name) && all.indexOf(name) === i);

// 3. клиенты: профиль поведения и график появления в банке
const profiles = [];
const usedIds = new Set();
for (let i = 0; i < CLIENTS; i++) {
  const female = i % 2 === 1;
  const [lastName, firstName, patronymic] = (female ? FEMALE : MALE)[Math.floor(i / 2) % 30];
  const birthYear = int(1962, 2004);
  const birth = `${birthYear}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
  let idNumber;
  do {
    idNumber = `${female ? 4 : 3}${birth.slice(8, 10)}${birth.slice(5, 7)}${birth.slice(2, 4)}${pick('ABCEHKM')}${String(int(1, 999)).padStart(3, '0')}PB${int(0, 9)}`;
  } while (usedIds.has(idNumber));
  usedIds.add(idNumber);
  const salary = money(900, 4200);
  profiles.push({
    login: `${latin(lastName).replace(/[^a-z]/g, '')}.${latin(firstName)[0]}${i}`,
    lastName,
    firstName,
    patronymic,
    birth,
    idNumber,
    passport: `${pick(['MP', 'MC', 'HB', 'KH'])}${String(1000000 + i * 15731 + int(0, 9999)).slice(-7)}`,
    phone: `+375${pick(['29', '33', '44', '25'])}${String(int(1000000, 9999999))}`,
    // первые 35 клиентов уже обслуживаются, остальные приходят в течение периода
    joinDay: i < 35 ? int(0, 2) : int(3, DAYS - 5),
    salary,
    advanceDay: int(5, 12),
    employer: pick(EMPLOYERS),
    employerBank: pick(['DRZH', 'MRKT']),
    activity: 0.5 + rnd(),
    wantsCard: chance(0.85),
    wantsDeposit: chance(0.4),
    wantsLoan: chance(0.5),
    wantsUsd: chance(0.3),
    bills: BILLS.filter(() => chance(0.6)).map((name) => ({
      name,
      day: int(1, 25),
      requisite: name === 'Мобильный оператор «Синий»' ? null : requisiteFor(providerByName(name).requisite_regex)
    }))
  });
}

/** Состояние клиента в симуляции: user, client, счета, карта, шаблоны. */
const actors = [];
async function attach(login, profile) {
  const user = await userModel.findByLogin(login);
  const client = await clientModel.findByUserId(user.id);
  const accounts = await accountModel.listByClient(client.id);
  const card = await one("SELECT id FROM cards WHERE client_id = ? AND status = 'active' ORDER BY id LIMIT 1", [
    client.id
  ]);
  const actor = {
    ...profile,
    user,
    client,
    byn: accounts.find((a) => a.currency === 'BYN' && a.kind === 'current'),
    card: card?.id ?? null,
    templates: {},
    autopay: false
  };
  actors.push(actor);
  return actor;
}

// у anna и igor те же привычки, что у остальных
for (const [login, extra] of [
  ['anna', { salary: 260000, wantsDeposit: false, wantsLoan: false }],
  ['igor', { salary: 210000, wantsLoan: false }]
]) {
  await attach(login, {
    ...profiles[0],
    ...extra,
    login,
    employer: 'ООО «ЭПАМ Системз»',
    employerBank: 'MRKT',
    advanceDay: 8,
    activity: 1.2,
    wantsCard: true,
    wantsUsd: login === 'igor',
    phone: login === 'anna' ? '+375291112233' : '+375297778899',
    bills: BILLS.slice(0, 3).map((name, k) => ({
      name,
      day: 10 + k * 3,
      requisite: name === 'Мобильный оператор «Синий»' ? null : requisiteFor(providerByName(name).requisite_regex)
    }))
  });
}

const pendingKyc = new Map(); // clientId -> профиль
const applicationsToSign = []; // { actor, id }

async function joinBank(profile, day, decide = true) {
  const res = await op('регистрация', () =>
    register({
      login: profile.login,
      password: 'Taler2026',
      passwordRepeat: 'Taler2026',
      lastName: profile.lastName,
      firstName: profile.firstName,
      patronymic: profile.patronymic,
      idNumber: profile.idNumber,
      passport: profile.passport,
      phone: profile.phone,
      birthDate: profile.birth,
      email: `${profile.login}@example.by`
    })
  );
  if (res && decide) pendingKyc.set(res.clientId, { profile, day });
}

/** Сотрудники разбирают очереди: анкеты, ручные заявки на кредит, задержанные переводы. */
async function staffWork() {
  for (const [clientId, { profile }] of pendingKyc) {
    pendingKyc.delete(clientId);
    if (chance(0.04)) {
      await op('анкета отклонена', () =>
        rejectClient(clientId, staff.operator, 'Данные паспорта не совпадают с копией документа')
      );
      continue;
    }
    const account = await op('анкета проверена', () => verifyClient(clientId, staff.operator));
    if (account) {
      const actor = await attach(profile.login, profile);
      await op('взнос наличных', () =>
        cashOperation(staff.operator, { iban: actor.byn.iban, amount: money(100, 1500), direction: 'in' })
      );
    }
  }
  for (const a of await rows("SELECT id, client_id FROM loan_applications WHERE status = 'manual_review'")) {
    if (keep.loans.has(a.id)) continue;
    const approve = chance(0.7);
    const done = await op(approve ? 'кредит одобрен специалистом' : 'кредит отклонён специалистом', () =>
      loanService.decide(staff.credit, a.id, {
        approve,
        comment: approve ? 'Доход подтверждён справкой' : 'Высокая долговая нагрузка'
      })
    );
    const actor = actors.find((x) => x.client.id === a.client_id);
    if (done && approve && actor) applicationsToSign.push({ actor, id: a.id });
  }
  for (const c of await rows("SELECT id FROM fraud_cases WHERE status = 'open'")) {
    if (keep.fraud.has(c.id)) continue;
    const approve = chance(0.8);
    await op(approve ? 'антифрод: перевод одобрен' : 'антифрод: перевод отклонён', () =>
      transferService.reviewHeldTransfer(staff.monitor, c.id, {
        approve,
        comment: approve ? 'Клиент подтвердил операцию по телефону' : 'Клиент не подтвердил перевод'
      })
    );
  }
}

async function transfer(actor, input) {
  const res = await op('перевод клиенту', () => transferService.createTransfer(actor.user.id, input));
  if (res?.otpCode)
    await op('перевод подтверждён кодом', () =>
      transferService.confirmTransfer(actor.user.id, res.intent.id, res.otpCode)
    );
  return res;
}

/** Один день клиента. */
async function clientDay(actor, day, date) {
  const dom = Number(date.slice(8, 10));
  const month = Number(date.slice(5, 7));
  const MONTHS = [
    'январь',
    'февраль',
    'март',
    'апрель',
    'май',
    'июнь',
    'июль',
    'август',
    'сентябрь',
    'октябрь',
    'ноябрь',
    'декабрь'
  ];
  const salary = (part, label) =>
    op('зарплата', () =>
      interbankService.registerIncoming(staff.operator, {
        iban: actor.byn.iban,
        bankCode: actor.employerBank,
        name: actor.employer,
        amount: Math.round(actor.salary * part),
        purpose: `${label} за ${MONTHS[(month + (label === 'Заработная плата' ? 10 : 11)) % 12]}`
      })
    );
  if (dom === actor.advanceDay) await salary(0.4, 'Аванс');
  if (dom === actor.advanceDay + 15) await salary(0.6, 'Заработная плата');

  if (actor.wantsCard && !actor.card && chance(0.3)) {
    const card = await op('выпуск карты', () =>
      issueCard(actor.user.id, {
        accountId: actor.byn.id,
        system: pick(['belkart', 'visa', 'mastercard']),
        pin: '1234'
      })
    );
    if (card) actor.card = card.id;
  }

  // покупки картой
  if (actor.card) {
    const n = chance(0.55 * actor.activity) ? int(1, 2) : 0;
    for (let k = 0; k < n; k++) {
      const [place, online, min, max] = pick(SHOPS);
      await op('покупка картой', () => purchase(actor.user.id, actor.card, { amount: int(min, max), online, place }));
    }
  }

  // ежемесячные счета, первая оплата сохраняет шаблон
  for (const bill of actor.bills) {
    if (bill.day !== dom || actor.templates[bill.name] === 'auto') continue;
    const provider = providerByName(bill.name);
    const amount = Math.max(provider.min_amount, money(8, bill.name === 'Энергосбыт' ? 70 : 40));
    const first = !actor.templates[bill.name];
    const paid = await op('оплата услуги', () =>
      pay(actor.user.id, {
        providerId: provider.id,
        fromAccountId: actor.byn.id,
        amount,
        requisite: bill.requisite ?? actor.phone,
        templateName: first ? bill.name.replace(/[«»]/g, '').slice(0, 40) : undefined
      })
    );
    if (paid && first) {
      const t = await one(
        'SELECT id FROM payment_templates WHERE client_id = ? AND provider_id = ? ORDER BY id DESC LIMIT 1',
        [actor.client.id, provider.id]
      );
      actor.templates[bill.name] = t?.id ?? true;
    } else if (paid && typeof actor.templates[bill.name] === 'number' && chance(0.25)) {
      // после второй оплаты часть клиентов переводит счёт на автоплатёж
      const ok = await op('автоплатёж', () =>
        createAutopayment(actor.user.id, { templateId: actor.templates[bill.name], amount, day: bill.day })
      );
      if (ok) actor.templates[bill.name] = 'auto';
    }
  }

  // переводы знакомым
  if (chance(0.05 * actor.activity)) {
    const to = pick(actors.filter((x) => x !== actor));
    await transfer(actor, {
      kind: 'client',
      fromAccountId: actor.byn.id,
      toIban: to.byn.iban,
      amount: money(10, 250),
      comment: pick(['За обед', 'Долг', 'На подарок', 'За билеты', 'Спасибо!', 'Коммуналка', ''])
    });
  }
  // редкий крупный перевод новому получателю уходит на проверку антифрода
  if (day < DAYS - 1 && chance(0.004)) {
    const to = pick(actors.filter((x) => x !== actor));
    await transfer(actor, {
      kind: 'client',
      fromAccountId: actor.byn.id,
      toIban: to.byn.iban,
      amount: money(1500, 4000),
      comment: 'Покупка'
    });
  }

  // валютный счёт и покупка валюты
  if (actor.wantsUsd && !actor.usd && chance(0.02)) {
    const acc = await op('открытие валютного счёта', () =>
      openForUser(actor.user.id, { kind: 'current', currency: pick(['USD', 'USD', 'EUR']) })
    );
    if (acc) actor.usd = acc;
  }
  if (actor.usd && chance(0.02)) {
    await transfer(actor, {
      kind: 'own',
      fromAccountId: actor.byn.id,
      toAccountId: actor.usd.id,
      amount: money(100, 600),
      comment: 'Покупка валюты'
    });
  }

  // переводы в другие банки
  if (chance(0.008 * actor.activity)) {
    const bank = pick(['DRZH', 'MRKT']);
    const res = await op('перевод в другой банк', () =>
      interbankService.createTransfer(actor.user.id, {
        fromAccountId: actor.byn.id,
        iban: buildIban(bank, String(int(3000, 3999)), int(1000, 99999)),
        name: `${pick(MALE)[0]} ${pick(MALE)[1]}`,
        amount: money(30, 400),
        purpose: pick(['Возврат долга', 'Оплата аренды', 'Перевод родственнику'])
      })
    );
    if (res?.otpCode)
      await op('перевод в другой банк подтверждён', () =>
        interbankService.confirm(actor.user.id, res.transfer.id, res.otpCode)
      );
  }

  // наличные в кассе
  if (chance(0.015)) {
    await op('касса', () =>
      cashOperation(staff.operator, {
        iban: actor.byn.iban,
        amount: money(50, 400),
        direction: chance(0.5) ? 'in' : 'out'
      })
    );
  }

  // вклад из свободного остатка
  if (actor.wantsDeposit && !actor.deposit && chance(0.03)) {
    const balance = (await accountModel.findById(actor.byn.id)).balance;
    const product = pick(depositProducts.filter((p) => p.currency === 'BYN'));
    const amount = Math.floor((balance * int(30, 60)) / 100 / 100) * 100;
    if (amount >= product.min_amount) {
      const d = await op('открытие вклада', () =>
        openDeposit(actor.user.id, { productId: product.id, sourceAccountId: actor.byn.id, amount })
      );
      if (d) actor.deposit = { id: d.id ?? d.depositId, revocable: product.revocable };
    }
  }
  if (actor.deposit?.revocable && !actor.depositClosed && chance(0.002)) {
    if (await op('досрочное закрытие вклада', () => closeEarly(actor.user.id, actor.deposit.id)))
      actor.depositClosed = true;
  }

  // кредит
  if (actor.wantsLoan && !actor.applied && day > 5 && chance(0.03)) {
    actor.applied = true;
    const product = pick(loanProducts);
    const amount = Math.min(
      product.max_amount,
      Math.max(product.min_amount, Math.round(money(800, 9000) / 10000) * 10000)
    );
    const term = Math.min(product.max_term, Math.max(product.min_term, pick([6, 12, 18, 24, 36])));
    const application = await op('заявка на кредит', () =>
      loanService.apply(actor.user.id, {
        productId: product.id,
        amount,
        termMonths: term,
        scheduleType: chance(0.7) ? 'annuity' : 'differentiated',
        targetAccountId: actor.byn.id,
        income: actor.salary,
        obligations: chance(0.3) ? money(50, 400) : 0,
        experienceMonths: int(3, 180),
        dependents: int(0, 2)
      })
    );
    if (application?.status === 'approved') applicationsToSign.push({ actor, id: application.id });
  }
  if (actor.loanId && chance(0.004)) {
    await op('частичное досрочное погашение', () =>
      repaymentService.repayPartial(actor.user.id, actor.loanId, {
        amount: money(100, 600),
        mode: chance(0.5) ? 'term' : 'payment'
      })
    );
  }
}

async function signApproved() {
  while (applicationsToSign.length) {
    const { actor, id } = applicationsToSign.shift();
    const code = await op('код подписи договора', () => loanService.requestSignCode(actor.user.id, id));
    if (!code) continue;
    if (await op('выдача кредита', () => loanService.sign(actor.user.id, id, code))) {
      actor.loanId = (await one('SELECT id FROM loans WHERE application_id = ?', [id]))?.id ?? null;
    }
  }
}

// 4. день за днём
try {
  for (let day = 0; day < DAYS; day++) {
    const date = await (await import('../server/shared/bank-date.js')).currentBankDate();
    for (const p of profiles.filter((x) => x.joinDay === day)) await joinBank(p, day);
    await staffWork();
    await signApproved();
    for (const actor of actors) await clientDay(actor, day, date);
    await op('закрытие дня', () => advanceDays(staff.admin, 1));
    if (day % 10 === 9) console.log(`${date}: прожито дней ${day + 1} из ${DAYS}, клиентов ${actors.length}`);
  }
  // сегодня: свежие анкеты и заявки ждут сотрудников
  for (let k = 0; k < 3; k++) {
    const p = {
      ...profiles[k],
      login: `new.client${k + 1}`,
      idNumber: `3${10 + k}0190K70${k}PB1`,
      passport: `KB${1234560 + k}`,
      lastName: pick(MALE)[0]
    };
    await joinBank(p, DAYS, false);
  }
  for (const actor of actors.filter((a) => !a.applied && a.wantsLoan).slice(0, 2)) {
    await op('заявка на кредит', () =>
      loanService.apply(actor.user.id, {
        productId: loanProducts[0].id,
        amount: 900000,
        termMonths: 36,
        scheduleType: 'annuity',
        targetAccountId: actor.byn.id,
        income: actor.salary,
        obligations: money(100, 300),
        experienceMonths: int(12, 60),
        dependents: int(0, 2)
      })
    );
  }
} finally {
  for (const s of savedSettings) await pool.query('UPDATE settings SET value = ? WHERE `key` = ?', [s.value, s.key]);
}
// для показа сотрудники входят по паролю, включить обратно: npm run staff2fa:on
await pool.query("UPDATE settings SET value = '0' WHERE `key` = 'security.require_2fa_staff'");

const counts = await one(`SELECT
  (SELECT count(*) FROM clients) AS clients,
  (SELECT count(*) FROM accounts WHERE owner_client_id IS NOT NULL) AS accounts,
  (SELECT count(*) FROM documents) AS documents,
  (SELECT count(*) FROM postings) AS postings,
  (SELECT count(*) FROM card_operations) AS card_ops,
  (SELECT count(*) FROM payments) AS payments,
  (SELECT count(*) FROM deposits) AS deposits,
  (SELECT count(*) FROM loans) AS loans,
  (SELECT count(*) FROM audit_log) AS audit`);
console.log('\nОпераций по видам:');
for (const [k, v] of Object.entries(stats).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
const failed = Object.entries(failures).sort((a, b) => b[1] - a[1]);
if (failed.length) {
  console.log('\nНе выполнено (обычные отказы бизнес-правил: нет денег, лимиты, проверки):');
  for (const [k, v] of failed.slice(0, 15)) console.log(`  ${v} × ${k}`);
}
console.log('\nВ базе:', counts);
console.log(
  'Готово. Вход: anna, igor, сотрудники admin, operator, credit, monitor; у новых клиентов логины вида kovalev.a0, пароль Taler2026.'
);
await pool.end();
