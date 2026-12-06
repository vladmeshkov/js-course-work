import { html, raw } from './html.js';

// Линейные значки 24 x 24 (контур цвета текста). Используются в списках операций и счетов.
const PATHS = {
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.5L22 7H6"/>',
  bag: '<path d="M5 7h14l-1 14H6L5 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
  food: '<path d="M7 2v20"/><path d="M4 2v6a3 3 0 0 0 6 0V2"/><path d="M17 22V2c-2.5 1-4 4-4 8h4"/>',
  car: '<path d="M5 16l1.6-5.6A2 2 0 0 1 8.5 9h7a2 2 0 0 1 1.9 1.4L19 16"/><rect x="3" y="16" width="18" height="4" rx="1.5"/><path d="M7 20v1.5M17 20v1.5"/>',
  pill: '<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M9.5 9.5l5 5"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  transfer: '<path d="M4 8h15l-4-4"/><path d="M20 16H5l4 4"/>',
  in: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/>',
  out: '<path d="M12 15V3"/><path d="M7 8l5-5 5 5"/><path d="M4 20h16"/>',
  cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/>',
  percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  coins:
    '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20"/><path d="M6 15h4"/>',
  wallet:
    '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 8h-5a3 3 0 0 0 0 6h5z"/>',
  safe: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="12" cy="12" r="4"/><path d="M12 8v1.5M12 14.5V16M8 12h1.5M14.5 12H16"/>',
  heart: '<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  swap: '<path d="M7 4L3 8l4 4"/><path d="M3 8h14"/><path d="M17 20l4-4-4-4"/><path d="M21 16H7"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/>',
  shield: '<path d="M12 3l8 3v6c0 4.6-3.4 8.2-8 9-4.6-.8-8-4.4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  telegram: '<path d="M21 4L3 11.2l6 2.3L19 7l-7.6 7.6.6 6.4 3.4-4.2 4.6 3.2z"/>',
  vk: '<path d="M3 7h3c.7 3.5 2.4 5.6 4 6V7h3v3.5c1.6-.2 3-1.8 3.6-3.5h3c-.6 2.4-2.3 4.3-3.8 5 1.6.6 3.4 2.4 4.2 5h-3.3c-.7-1.7-2.2-3-3.7-3.2V17h-.6C7.4 17 3.7 13.4 3 7z"/>',
  youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9.2v5.6l5-2.8z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  news: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>'
};

/** Значок как разметка SVG. */
export function icon(name, size = 22) {
  return html`<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${raw(PATHS[name] ?? PATHS.receipt)}</svg>`;
}

/** Значок операции по виду документа и описанию: покупка в кафе, оплата связи, зарплата и т. д. */
export function opIconName(type, text = '') {
  const t = String(text);
  switch (type) {
    case 'card_purchase':
      if (/кафе|ресторан|васильки|кофе/i.test(t)) return 'food';
      if (/азс|яндекс go|такси|нефть/i.test(t)) return 'car';
      if (/аптек/i.test(t)) return 'pill';
      if (/кино|silver/i.test(t)) return 'film';
      if (/wildberries|ozon|21vek|kufar|интернет|спортмастер/i.test(t)) return 'bag';
      return 'cart';
    case 'payment':
      if (/мобильн|мтс|a1|life|телефон/i.test(t)) return 'phone';
      if (/энерго|вод|газ|жку|коммун|тепло/i.test(t)) return 'home';
      if (/фонд|приют|благотвор/i.test(t)) return 'heart';
      return 'receipt';
    case 'transfer_client':
    case 'transfer_own':
      return 'transfer';
    case 'interbank_in':
      return 'in';
    case 'interbank_out':
      return 'out';
    case 'cash_in':
    case 'cash_out':
    case 'topup':
      return 'cash';
    case 'deposit_open':
    case 'deposit_interest':
    case 'deposit_return':
    case 'deposit_clawback':
      return 'coins';
    case 'loan_issue':
    case 'loan_payment':
    case 'loan_partial':
    case 'loan_payoff':
      return 'percent';
    default:
      return 'receipt';
  }
}

/** Кружок со значком операции; поступления отмечены зелёным. */
export function opIcon(type, text, incoming = false) {
  return html`<span class="op-ico${incoming ? ' op-ico--in' : ''}">${icon(opIconName(type, text))}</span>`;
}
