import { html } from './html.js';
import { icon } from './icons.js';

/**
 * Герой каталога продуктов: заголовок, подзаголовок, ключевые цифры и объёмная картинка.
 * @param {{title:string, lead:string, img:string, facts:[string,string][]}} p
 */
export function catalogHero({ title, lead, img, facts }) {
  return html`<section class="cat-hero">
  <div class="cat-hero__text">
    <h1>${title}</h1>
    <p class="cat-hero__lead">${lead}</p>
    <div class="cat-hero__facts">${facts.map(([value, label]) => html`<div><b>${value}</b><small>${label}</small></div>`)}</div>
  </div>
  <img class="cat-hero__img" src="/img/3d/${img}.webp" alt="" width="260" height="260">
</section>`;
}

/**
 * Карточка продукта: значок, название, ставка, список условий с точками и кнопка (у сотрудника кнопки нет).
 * @param {{href:string|null, img:string, name:string, rate:string, points:string[], cta:string, popular?:boolean}} p
 */
export function offerCard({ href, img, name, rate, points, cta, popular = false }) {
  return html`<article class="offer${popular ? ' offer--popular' : ''}">
  ${popular ? html`<span class="offer__badge">Популярный</span>` : ''}
  <img class="offer__img" src="/img/3d/${img}.webp" alt="" width="84" height="84" loading="lazy">
  <h2 class="offer__name">${name}</h2>
  <div class="offer__rate">${rate}<small> годовых</small></div>
  <ul class="dots">${points.map((p) => html`<li>${p}</li>`)}</ul>
  ${href ? html`<a class="btn offer__cta" href="${href}">${cta} →</a>` : ''}
</article>`;
}

/** Полоса доверия под каталогом. */
export function trustStrip(items) {
  return html`<section class="trust">${items.map(
    ([ico, title, text]) =>
      html`<div class="trust__item"><span class="op-ico op-ico--lg">${icon(ico, 24)}</span><div><b>${title}</b><small>${text}</small></div></div>`
  )}</section>`;
}
