import { formatAmount } from '../../shared/money.js';
import { formatIban } from '../../shared/iban.js';
import { formatDate } from '../../shared/dates.js';
import { createDocument, fact, table, footer } from '../../shared/pdf.js';
import { buildXlsx } from '../../shared/xlsx.js';

/*
 * Представления документов клиента: выписка (PDF и Excel), справка об остатке, квитанция об оплате.
 * Получают готовые данные от сервисов и только оформляют их, запросов к базе не делают.
 */

const fullName = (c) => [c.last_name, c.first_name, c.patronymic].filter(Boolean).join(' ');
const money = (minor, currency) => `${formatAmount(minor)} ${currency}`;

/**
 * Выписка в Excel: поступления и списания отдельными столбцами, остаток после каждой операции.
 * @param {Awaited<ReturnType<typeof import('./statement.service.js').getStatement>>} s
 * @returns {Buffer}
 */
export function statementXlsx(s) {
  const cur = s.account.currency;
  return buildXlsx({
    title: `Выписка по счёту ${formatIban(s.account.iban)}`,
    subtitle: `${fullName(s.client)}, ${cur}. Период с ${formatDate(s.from)} по ${formatDate(s.to)}. Входящий остаток ${money(s.opening, cur)}`,
    sheet: 'Выписка',
    columns: [
      { header: 'Дата', width: 12, type: 'date' },
      { header: 'Операция', width: 58 },
      { header: `Поступление, ${cur}`, width: 18, type: 'money' },
      { header: `Списание, ${cur}`, width: 18, type: 'money' },
      { header: `Остаток, ${cur}`, width: 18, type: 'money' }
    ],
    rows: s.operations.map((o) => [
      o.date,
      o.description,
      o.amount > 0 ? o.amount : null,
      o.amount < 0 ? -o.amount : null,
      o.balance
    ]),
    total: ['', 'Итого за период, исходящий остаток', s.credit, -s.debit, s.closing]
  });
}

/** Выписка в PDF: реквизиты счёта, итоги периода и таблица операций. */
export function statementPdf(s) {
  const cur = s.account.currency;
  const doc = createDocument('Выписка по счёту', `за период с ${formatDate(s.from)} по ${formatDate(s.to)}`);
  fact(doc, 'Владелец', fullName(s.client));
  fact(doc, 'Номер счёта', formatIban(s.account.iban));
  fact(doc, 'Валюта', cur);
  fact(doc, 'Входящий остаток', money(s.opening, cur));
  fact(doc, 'Поступления', money(s.credit, cur));
  fact(doc, 'Списания', money(s.debit, cur));
  fact(doc, 'Исходящий остаток', money(s.closing, cur));
  doc.moveDown(0.8);
  table(
    doc,
    [
      { title: 'Дата', width: 70 },
      { title: 'Операция', width: 215 },
      { title: 'Сумма', width: 105, align: 'right' },
      { title: 'Остаток', width: 105, align: 'right' }
    ],
    s.operations.map((o) => [formatDate(o.date), o.description, formatAmount(o.amount), formatAmount(o.balance)])
  );
  if (!s.operations.length)
    doc.moveDown(0.5).font('regular').fontSize(10).text('За выбранный период операций не было.');
  footer(
    doc,
    `Документ сформирован автоматически на банковскую дату ${formatDate(s.today)}. Получатель: ${fullName(s.client)}.`
  );
  return doc;
}

/** Справка об остатке на счёте на дату. */
export function certificatePdf(c) {
  const cur = c.account.currency;
  const doc = createDocument('Справка об остатке на счёте', `по состоянию на ${formatDate(c.date)}`);
  doc
    .font('regular')
    .fontSize(11)
    .text(
      `Настоящая справка подтверждает, что на счёте ${formatIban(c.account.iban)}, владелец ${fullName(c.client)}, по состоянию на ${formatDate(c.date)} находятся денежные средства.`
    );
  doc.moveDown(0.8);
  fact(doc, 'Остаток на счёте', money(c.balance, cur));
  fact(doc, 'Из них зарезервировано', money(c.held, cur));
  fact(doc, 'Доступно', money(c.balance - c.held, cur));
  footer(doc, 'Справка сформирована автоматически и действительна на указанную дату.');
  return doc;
}

/** Квитанция об оплате услуги. */
export function receiptPdf(r) {
  const doc = createDocument(`Квитанция об оплате № ${r.id}`, `от ${String(r.bank_date).slice(0, 10)}`);
  fact(doc, 'Получатель', r.provider_name);
  fact(doc, 'Категория', r.category_name);
  fact(doc, r.requisite_label ?? 'Реквизит', r.requisite);
  fact(doc, 'Со счёта', formatIban(r.iban));
  fact(doc, 'Сумма', money(r.amount, 'BYN'));
  fact(doc, 'Комиссия', money(r.fee, 'BYN'));
  fact(doc, 'Списано', money(r.amount + r.fee, 'BYN'));
  footer(doc, 'Платёж проведён в системе ТалерБанк.');
  return doc;
}
