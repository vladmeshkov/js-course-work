// Разметка страниц и общих блоков хранится в файлах .html рядом с их модулями. Файл загружается один раз,
// разбирается в <template>, а модуль страницы только готовит данные и подставляет их по атрибутам:
//
//   data-text="ключ"                  текст элемента (всегда как текст, без разбора HTML)
//   data-attr="href:ключ; title:ключ" атрибуты; false, null и undefined убирают атрибут, true ставит пустой
//   data-class="is-on:ключ"           класс по условию
//   data-svg="ключ"                   готовая разметка SVG из доверенного источника (QR-код с сервера)
//   <template data-if="ключ">         вставляется, если значение истинно; data-unless - если ложно
//   <template data-each="ключ">       повторяется для каждого элемента массива; внутри ключи ищутся
//                                     сначала в элементе, затем снаружи
//   <template data-slot="ключ">       на это место встаёт узел или фрагмент из данных (общий блок)
//   <template id="имя">               именованный шаблон, его заполняет код - view.part('имя', данные)
//
// Ключ может быть путём через точку (client.name). Служебные атрибуты после подстановки удаляются,
// поэтому в документе остаётся обычная разметка.

const cache = new Map();
const SELECTOR = '[data-text], [data-attr], [data-class], [data-svg]';

/** Значение по ключу. Данные внешних уровней находятся через цепочку прототипов (см. child). */
function get(scope, key) {
  return key.split('.').reduce((value, part) => (value == null ? undefined : value[part]), scope);
}

/** Вложенный уровень данных - элемент списка видит и свои поля, и поля страницы. */
function child(scope, item) {
  const inner = Object.create(scope ?? null);
  if (item !== null && typeof item === 'object') Object.assign(inner, item);
  inner.item = item;
  return inner;
}

/** Разбирает «имя атрибута поле; ...» из data-attr в пары. */
function pairs(spec) {
  return spec
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const at = s.indexOf(':');
      return [s.slice(0, at).trim(), s.slice(at + 1).trim()];
    });
}

/** Разбирает доверенную строку разметки в фрагмент. */
export function markup(text) {
  const t = document.createElement('template');
  t.innerHTML = String(text ?? '');
  return t.content;
}

/** Любое значение -> список узлов. Строки вставляются как текст, а не как HTML. */
function nodesOf(value) {
  if (value == null || value === false) return [];
  if (Array.isArray(value)) return value.flatMap(nodesOf);
  if (value instanceof Node) return [value];
  return [document.createTextNode(String(value))];
}

/** Подставляет данные во фрагмент или элемент. Возвращает тот же узел. */
export function fill(root, data) {
  const scope = data ?? {};
  // querySelectorAll не заглядывает внутрь <template>, поэтому вложенные шаблоны
  // заполнит рекурсивный вызов fill для их содержимого.
  for (const tpl of root.querySelectorAll(
    'template[data-if], template[data-unless], template[data-each], template[data-slot]'
  )) {
    let nodes = [];
    const { dataset } = tpl;
    if (dataset.each !== undefined) {
      nodes = (get(scope, dataset.each) ?? []).map((item, index) => {
        const inner = child(scope, item);
        inner.index = index;
        return fill(tpl.content.cloneNode(true), inner);
      });
    } else if (dataset.slot !== undefined) {
      nodes = nodesOf(get(scope, dataset.slot));
    } else {
      const on = dataset.if !== undefined ? Boolean(get(scope, dataset.if)) : !get(scope, dataset.unless);
      if (on) nodes = [fill(tpl.content.cloneNode(true), scope)];
    }
    tpl.replaceWith(...nodes);
  }
  const els = [...root.querySelectorAll(SELECTOR)];
  if (root instanceof Element && root.matches(SELECTOR)) els.unshift(root);
  for (const el of els) {
    const { dataset } = el;
    if (dataset.text !== undefined) {
      el.textContent = get(scope, dataset.text) ?? '';
      delete dataset.text;
    }
    if (dataset.attr !== undefined) {
      for (const [name, key] of pairs(dataset.attr)) {
        const value = get(scope, key);
        if (value == null || value === false) el.removeAttribute(name);
        else el.setAttribute(name, value === true ? '' : String(value));
      }
      delete dataset.attr;
    }
    if (dataset.class !== undefined) {
      for (const [name, key] of pairs(dataset.class)) el.classList.toggle(name, Boolean(get(scope, key)));
      delete dataset.class;
    }
    if (dataset.svg !== undefined) {
      el.replaceChildren(markup(get(scope, dataset.svg)));
      delete dataset.svg;
    }
  }
  return root;
}

/**
 * Загружает файл разметки (путь относительно модуля - view(import.meta.url, 'page.html')).
 * Возвращает объект, где render(данные) - основная разметка, part(имя, данные) - именованный шаблон.
 */
export async function view(base, file) {
  const url = new URL(file, base).href;
  if (!cache.has(url)) {
    cache.set(
      url,
      fetch(url).then((r) => {
        if (!r.ok) throw new Error(`Нет файла разметки ${file}`);
        return r.text();
      })
    );
  }
  let text;
  try {
    text = await cache.get(url);
  } catch (error) {
    // Неудачную загрузку не запоминаем - при следующем открытии страницы файл запросится снова.
    cache.delete(url);
    throw error;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = text;
  const parts = {};
  for (const t of [...tpl.content.children].filter((el) => el.matches('template[id]'))) {
    parts[t.id] = t;
    t.remove();
  }
  return {
    render: (data) => fill(tpl.content.cloneNode(true), data),
    part(name, data) {
      if (!parts[name]) throw new Error(`Нет шаблона ${name} в ${file}`);
      return fill(parts[name].content.cloneNode(true), data);
    }
  };
}
