import { formatAmount } from '../../shared/money.js';
import { formatIban } from '../../shared/iban.js';
import { formatDate } from '../../shared/dates.js';
import { createDocument, fact, footer } from '../../shared/pdf.js';

const money = (minor, currency) => `${formatAmount(minor)} ${currency}`;

/** Квитанция об оплате услуги (данные от paymentService.getReceipt). */
export function receiptPdf(r) {
  const doc = createDocument(`Квитанция об оплате № ${r.id}`, `от ${formatDate(r.bank_date)}`);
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
