// Движение в интерфейсе. Каждая анимация здесь что-то сообщает, а не просто украшает:
//   - блоки проявляются по очереди и тем самым подсказывают порядок чтения;
//   - сумма «набегает» и притягивает взгляд к итогу;
//   - полоса загрузки и крутилка на кнопке говорят «запрос ушёл, ждите».
// Если в системе включено «уменьшить движение», всё это выключается.

const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const CONTAINERS = '.tiles, .quad, .metrics, .card-row, .split, .row, .overview';
let observer = null;
let bar = null;
let loader = null;
let loaderTimer = 0;
let pending = 0;

function format(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Создаёт полосу загрузки и экран загрузки (один раз). */
export function setup() {
  if (bar) return;
  bar = document.createElement('div');
  bar.className = 'navbar-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  // Экран загрузки показываем, только если ответ задержался дольше 350 мс, иначе быстрые переходы мигали бы.
  loader = document.createElement('div');
  loader.className = 'loader';
  loader.setAttribute('role', 'status');
  loader.setAttribute('aria-live', 'polite');
  loader.innerHTML =
    '<div class="loader__ring"><img src="/img/emblem.png" alt="" width="64" height="64"></div><span class="loader__text">Загрузка</span>';
  document.body.appendChild(loader);
}

/** Запрос начался: показываем полосу, а при долгом ожидании и экран загрузки. */
export function busy() {
  setup();
  pending += 1;
  // Перезапуск CSS-анимации: убрать класс, заставить браузер пересчитать раскладку, вернуть класс.
  bar.classList.remove('is-active');
  void bar.offsetWidth;
  bar.classList.add('is-active');
  clearTimeout(loaderTimer);
  loaderTimer = setTimeout(() => loader.classList.add('is-on'), 350);
}

/** Запрос закончился. */
export function done() {
  pending = Math.max(0, pending - 1);
  if (pending) return;
  bar?.classList.remove('is-active');
  clearTimeout(loaderTimer);
  loader?.classList.remove('is-on');
}

/** Включает эффекты на только что показанной странице (root - контейнер страницы). */
export function init(root) {
  revealBlocks(root);
  countUp(root);
  growProgress(root);
  tiltCards(root);
}

// Блоки страницы, которые проявляются по очереди. Сами сетки не прячем - проявляются их дети.
const REVEAL = ':scope > *:not(.crumbs):not(.alert), .tiles > *, .quad > *, .metrics > *, .card-row > *, .split > *';

/** Блоки мягко проявляются, когда доходят до экрана, соседи - с небольшой задержкой друг за другом. */
function revealBlocks(root) {
  observer?.disconnect();
  const targets = [...root.querySelectorAll(REVEAL)].filter((el) => !(el.matches(CONTAINERS) && el.children.length));
  const reveal = (el) => el.classList.add('is-in');
  if (calm || !('IntersectionObserver' in window)) {
    targets.forEach(reveal);
    return;
  }

  const tall = window.innerHeight * 0.9;
  const hidden = targets.filter((el) => {
    // Высокий блок (таблица, длинный список) показываем сразу, иначе он ждал бы прокрутки.
    if (el.getBoundingClientRect().height > tall) return false;
    const index = el.parentElement ? [...el.parentElement.children].indexOf(el) : 0;
    el.classList.add('reveal');
    el.style.setProperty('--d', `${Math.min(index * 0.06, 0.36)}s`);
    return true;
  });

  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      reveal(entry.target);
      observer.unobserve(entry.target);
    }
  });
  hidden.forEach((el) => observer.observe(el));
}

/** Итоговая сумма [data-count] «набегает» от нуля, чтобы взгляд остановился на ней. */
function countUp(root) {
  if (calm) return;
  root.querySelectorAll('[data-count]').forEach((el) => {
    const end = Number(el.dataset.count);
    if (!Number.isFinite(end) || end < 1) return;
    let start = null;
    el.textContent = '0';
    const step = (time) => {
      start ??= time;
      const t = Math.min((time - start) / 900, 1);
      el.textContent = format(end * (1 - (1 - t) ** 3)); // быстро в начале, плавно в конце
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Полосы прогресса [data-progress] растут от нуля до своего значения. */
function growProgress(root) {
  root.querySelectorAll('[data-progress]').forEach((el) => {
    const value = Math.max(0, Math.min(100, Number(el.dataset.progress)));
    if (calm) {
      el.style.width = `${value}%`;
      return;
    }
    el.style.width = '0%';
    // Два кадра подряд: сначала браузер рисует ноль, и только потом анимирует до значения.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        el.style.width = `${value}%`;
      })
    );
  });
}

/** Банковская карта слегка наклоняется за указателем мыши. */
function tiltCards(root) {
  if (calm || !window.matchMedia?.('(hover: hover)').matches) return;
  root.querySelectorAll('.bank-card:not(.bank-card--new)').forEach((card) => {
    let frame = 0;
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        card.style.transform = `perspective(700px) rotateY(${(x * 9).toFixed(2)}deg) rotateX(${(-y * 9).toFixed(2)}deg)`;
      });
    });
    card.addEventListener('pointerleave', () => {
      cancelAnimationFrame(frame);
      card.style.transform = '';
    });
  });
}

export const reducedMotion = calm;
