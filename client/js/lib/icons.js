// Линейные значки 24 x 24 (контур цвета текста) лежат в спрайте /img/icons.svg. В разметке:
// <svg class="ico" width="18" height="18" aria-hidden="true"><use href="/img/icons.svg#safe"></use></svg>

/** Адрес значка в спрайте (для data-attr="href:..."). */
export function iconRef(name) {
  return `/img/icons.svg#${name}`;
}

/** Значок как узел DOM (для списков, которые строит код, например поиск в шапке). */
export function iconNode(name, size = 22) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', iconRef(name));
  svg.append(use);
  return svg;
}

/** Значок операции по виду документа и описанию - покупка в кафе, оплата связи, зарплата и т. д. */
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

/**
 * Кружок со значком операции для разметки; поступления отмечены зелёным:
 * <span data-attr="class:op.cls"><svg class="ico" width="22" height="22" aria-hidden="true"><use data-attr="href:op.ref"></use></svg></span>
 */
export function opIconOf(type, text, incoming = false) {
  return { cls: `op-ico${incoming ? ' op-ico--in' : ''}`, ref: iconRef(opIconName(type, text)) };
}
