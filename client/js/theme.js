// Тема оформления. Скрипт подключается в <head> без отложенной загрузки, чтобы класс выставился до первой отрисовки
// и страница не мигала светлым фоном. Выбор пользователя хранится в localStorage, по умолчанию берётся тема системы.
// Шапка перерисовывается при переходах, поэтому клик ловится делегированием, а подписи кнопок обновляет sync().
(function () {
  const root = document.documentElement;
  // признак «JavaScript работает», только тогда прячем блоки до появления на экране
  root.classList.add('js');
  let saved = null;
  try {
    saved = localStorage.getItem('theme');
  } catch {
    /* хранилище недоступно - останется тема системы */
  }
  const dark = saved
    ? saved === 'dark'
    : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.classList.toggle('dark', dark);

  // Подпись и состояние кнопок темы под текущую тему.
  function sync() {
    const isDark = root.classList.contains('dark');
    document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(isDark));
      const label = btn.querySelector('[data-theme-label]');
      if (label) label.textContent = isDark ? 'Светлая тема' : 'Тёмная тема';
    });
  }

  // Переключает тему и запоминает выбор.
  function toggle() {
    const next = !root.classList.contains('dark');
    root.classList.toggle('dark', next);
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light');
    } catch {
      /* без сохранения */
    }
    sync();
  }

  window.talerTheme = { sync: sync, toggle: toggle };
  document.addEventListener('DOMContentLoaded', function () {
    sync();
    // включаем плавные переходы только после первой отрисовки
    requestAnimationFrame(function () {
      root.classList.add('theme-ready');
    });
  });
})();
