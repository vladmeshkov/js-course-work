// Боковая панель формы: итог операции, подсказки и ссылки. Занимает правую колонку, чтобы форма не стояла на половине экрана.
import { html } from './html.js';
import { icon } from './icons.js';

/**
 * @param {{ title?: string, rows?: Array<[string, unknown, string?]>, heading?: string,
 *   tips?: Array<[string, string, string]>, links?: Array<[string, string, string?]>, img?: string }} opts
 *   rows: подпись, значение, id элемента значения (для обновления на лету);
 *   tips: значок, заголовок, текст; links: адрес, текст, подпись.
 */
export function asideCard({ title = 'Итог', rows = [], heading = '', tips = [], links = [], img = '' }) {
  return html`<aside class="aside-card">
  ${img ? html`<img class="aside-card__img" src="${img}" alt="" width="120" height="120">` : ''}
  ${
    rows.length
      ? html`<h2 class="aside-card__title">${title}</h2>
  <dl class="sum-list">${rows.map(([label, value, id]) => html`<div><dt>${label}</dt><dd${id ? html` id="${id}"` : ''}>${value}</dd></div>`)}</dl>`
      : ''
  }
  ${heading ? html`<h2 class="aside-card__title">${heading}</h2>` : ''}
  ${tips.length ? html`<ul class="tips">${tips.map(([ico, head, text]) => html`<li><span class="tips__ico">${icon(ico, 18)}</span><span><b>${head}</b>${text}</span></li>`)}</ul>` : ''}
  ${links.length ? html`<nav class="aside-links">${links.map(([href, text, sub]) => html`<a href="${href}"><span><b>${text}</b>${sub ? html`<small>${sub}</small>` : ''}</span>${icon('chevron', 18)}</a>`)}</nav>` : ''}
</aside>`;
}
