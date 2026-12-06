#!/usr/bin/env python3
"""Обновляет листинги приложения Б в готовой записке по текущему коду, остальной документ не меняется.

Код берётся теми же функциями, что и в build_app.py (LISTINGS, extract). Оформление абзацев (подпись листинга,
строка кода, «Продолжение приложения Б») копируется из самой записки. Подписи «Продолжение приложения Б»
ставятся с разрывом страницы на одну строку раньше места, где LibreOffice переносит текст: так разбивка не
зависит от мелких различий в вёрстке Word. Страницы меряются по копии всей записки со служебными метками
кеглем 1 пт у каждого абзаца приложения.

Использование: python3 sync_app_b.py записка.docx выход.docx
"""
import copy, os, re, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docx, pdfplumber
from docx.oxml.ns import qn
from build_app import LISTINGS, extract

LABEL = 'Продолжение приложения Б'
MARK_PT = 1  # кегль служебной метки в копии для замера


def text_of(p):
    return ''.join(t.text or '' for t in p.iter(qn('w:t')))


def find_bounds(body):
    ps = [el for el in body if el.tag == qn('w:p')]
    start = next(p for p in ps if text_of(p).strip() == 'ПРИЛОЖЕНИЕ Б')
    end = next(p for p in ps if text_of(p).strip() == 'ПРИЛОЖЕНИЕ В')
    return start, end


def templates(body, start, end):
    """Образцы абзацев из старого приложения Б."""
    kids = list(body)
    part = kids[kids.index(start) + 1:kids.index(end)]
    caption = next(p for p in part if text_of(p).startswith('Листинг Б.'))
    empty = part[part.index(caption) - 1]
    code = next(p for p in part if p.find('.//' + qn('w:rFonts')) is not None
                and p.find('.//' + qn('w:rFonts')).get(qn('w:ascii')) == 'Courier New' and text_of(p).strip())
    label = next(p for p in part if text_of(p).strip() == LABEL)
    label_empty = part[part.index(label) + 1]
    keep = part[:part.index(caption)]  # «(обязательное)», название приложения, пустая строка
    return keep, part[len(keep):], dict(caption=caption, empty=empty, code=code, label=label, label_empty=label_empty)


def set_text(p, text):
    runs = p.findall(qn('w:r'))
    for r in runs[1:]:
        p.remove(r)
    t = runs[0].find(qn('w:t'))
    t.text = text
    t.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')


def code_par(tpl, line):
    p = copy.deepcopy(tpl)
    set_text(p, line)
    ppr = p.find(qn('w:pPr'))
    if ppr.find(qn('w:rPr')) is None:  # высота пустой строки кода по Courier New 10, а не по стилю абзаца
        ppr.append(copy.deepcopy(p.find(qn('w:r')).find(qn('w:rPr'))))
    return p


def page_break_before(p):
    ppr = p.find(qn('w:pPr'))
    el = ppr.makeelement(qn('w:pageBreakBefore'), {})
    ppr.insert(1, el)


def listing_items():
    """Последовательность ('caption'|'empty'|'code', текст)."""
    items = []
    for n, (title, path, names) in enumerate(LISTINGS, 1):
        if n > 1:
            items.append(('empty', ''))
        items.append(('caption', f'Листинг Б.{n} – {title}'))
        items.append(('empty', ''))
        for k, name in enumerate(names):
            if k:
                items.append(('code', ''))
            items += [('code', line.replace('\t', '  ')) for line in extract(path, name)]
    return items


def build_elements(tpl, items, breaks, marks=False):
    out = []
    for i, (kind, text) in enumerate(items):
        if i in breaks:
            lab = copy.deepcopy(tpl['label'])
            page_break_before(lab)
            out += [lab, copy.deepcopy(tpl['label_empty'])]
        if kind == 'caption':
            p = copy.deepcopy(tpl['caption'])
            set_text(p, text)
        elif kind == 'empty':
            p = copy.deepcopy(tpl['empty'])
        else:
            p = code_par(tpl['code'], text)
        # метка «‹i›» кеглем 1 пт: по ней абзац находится в PDF. Пустые строки без метки,
        # иначе их высота считалась бы по метке, а не по знаку абзаца
        if marks and text:
            r = p.makeelement(qn('w:r'), {})
            rpr = r.makeelement(qn('w:rPr'), {})
            sz = rpr.makeelement(qn('w:sz'), {qn('w:val'): str(MARK_PT * 2)})
            rpr.append(sz)
            r.append(rpr)
            t = r.makeelement(qn('w:t'), {})
            t.text = f'‹{i}›'
            r.append(t)
            ppr = p.find(qn('w:pPr'))
            p.insert(list(p).index(ppr) + 1, r)
        out.append(p)
    return out


def apply(doc, items, breaks, marks=False):
    body = doc.element.body
    start, end = find_bounds(body)
    keep, old, tpl = templates(body, start, end)
    for el in old:
        body.remove(el)
    for el in build_elements(tpl, items, breaks, marks):
        end.addprevious(el)


def measure(src, items, breaks):
    """Для каждой страницы приложения Б: номера абзацев, верхняя строка и признак продолжения абзаца."""
    doc = docx.Document(src)
    apply(doc, items, breaks, marks=True)
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, 'm.docx')
        doc.save(path)
        subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', tmp, path],
                       check=True, capture_output=True, timeout=300)
        pages = []
        with pdfplumber.open(os.path.join(tmp, 'm.pdf')) as pdf:
            for pg in pdf.pages:
                small = [c for c in pg.chars if c['size'] < 2]
                ids = [int(x) for x in re.findall(r'‹(\d+)›', ''.join(c['text'] for c in small))]
                big = [c for c in pg.chars if c['size'] >= 2 and c['top'] < pg.height * 0.9]  # без номера страницы
                if not ids:  # страница вне приложения Б
                    continue
                top = min(c['top'] for c in big)
                first = ''.join(c['text'] for c in sorted(big, key=lambda c: c['x0']) if abs(c['top'] - top) < 2)
                # верхняя строка без метки: продолжение абзаца с прошлой страницы
                cont = not small or min(c['top'] for c in small) > top + 3
                pages.append((ids, first, cont))
    return pages


def plan_breaks(src, items):
    breaks = set()
    last = None
    for _ in range(40):
        pages = measure(src, items, breaks)
        problem = None
        prev_ids = []
        for n, (ids, first, cont) in enumerate(pages):
            if n and not first.startswith(LABEL):
                # страница начинается не с подписи: перенос произошёл сам, ставим разрыв на строку раньше
                problem = prev_ids[-1] if cont else ids[0]
                break
            prev_ids = ids or prev_ids
        if problem is None:
            return breaks, len(pages)
        k = problem - 1
        # страница не начинается с пустой строки или с середины подписи листинга
        while k > 0 and (items[k][0] != 'code' or not items[k][1].strip()):
            k -= 1
        # первая строка листинга переносится вместе с подписью
        if k >= 2 and items[k - 1][0] == 'empty' and items[k - 2][0] == 'caption':
            k -= 2
        if k == last:
            raise RuntimeError(f'разрыв не помогает перед абзацем {k}')
        last = k
        breaks.add(k)
    raise RuntimeError('слишком много итераций')


def main(src, out):
    items = listing_items()
    breaks, pages = plan_breaks(src, items)
    doc = docx.Document(src)
    apply(doc, items, breaks)
    doc.save(out)
    print(f'строк кода: {sum(k == "code" for k, _ in items)}, страниц приложения Б: {pages}, подписей «{LABEL}»: {len(breaks)}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
