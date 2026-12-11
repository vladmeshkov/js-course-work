// Флаги валют лежат файлами /img/flags/<код>.svg (прямоугольный 44 x 30) и <код>-round.svg (круглый значок).
// В разметке - <img class="flag flag--round" data-attr="src:flag.src; alt:flag.alt" width="40" height="40">

const NAMES = {
  usd: 'Флаг США',
  eur: 'Флаг Евросоюза',
  rub: 'Флаг России',
  cny: 'Флаг Китая',
  byn: 'Флаг Беларуси'
};

/** Адрес и подпись флага валюты; round - круглый значок для списков. Для неизвестной валюты null. */
export function flagOf(code, { round = false } = {}) {
  const key = String(code ?? '').toLowerCase();
  if (!NAMES[key]) return null;
  return { src: `/img/flags/${key}${round ? '-round' : ''}.svg`, alt: NAMES[key] };
}

/** Флаг как узел DOM (для списков, которые строит код). */
export function flagNode(code, w = 40, { round = false } = {}) {
  const f = flagOf(code, { round });
  if (!f) return document.createTextNode('');
  const img = document.createElement('img');
  img.className = round ? 'flag flag--round' : 'flag';
  img.src = f.src;
  img.alt = f.alt;
  img.width = w;
  img.height = round ? w : Math.round((w * 30) / 44);
  return img;
}
