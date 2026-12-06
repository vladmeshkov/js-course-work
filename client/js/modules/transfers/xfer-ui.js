import { html } from '../../lib/html.js';
import { icon } from '../../lib/icons.js';

const MODES = [
  ['client', 'Клиенту банка', '/transfers/new?kind=client', 'transfer'],
  ['own', 'Между своими счетами', '/transfers/new?kind=own', 'swap'],
  ['interbank', 'В другой банк', '/transfers/interbank', 'out']
];

/**
 * Общая шапка страниц перевода: заголовок, преимущества и выбор вида перевода.
 * @param {'client'|'own'|'interbank'} mode
 * @param {string} title
 * @param {string[]} perks
 */
export function xferHead(mode, title, perks) {
  return html`<div class="xfer-head">
  <h1 class="h-ico"><img src="/img/3d/${mode === 'interbank' ? 'two-banks' : 'phone-wifi'}.webp" alt="" width="64" height="64">${title}</h1>
  <div class="chips perks">${perks.map((p) => html`<span class="chip">${icon('check', 16)}${p}</span>`)}</div>
  <nav class="xfer-tabs" aria-label="Вид перевода">${MODES.map(
    ([key, label, href, ico]) =>
      html`<a class="xfer-tabs__item" aria-current="${key === mode ? 'page' : 'false'}" href="${href}">${icon(ico, 20)}${label}</a>`
  )}</nav>
</div>`;
}
