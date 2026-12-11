import { deflateRawSync } from 'node:zlib';

/*
 * Файл Excel (.xlsx) без сторонних библиотек - OOXML-пакет из нескольких XML-частей в ZIP-архиве.
 * Один лист - заголовок отчёта, подзаголовок, шапка таблицы (оранжевая заливка, закреплена, с автофильтром),
 * строки данных и строка «Итого». Суммы - числа с форматом «# ##0,00», отрицательные красным,
 * поэтому в Excel по ним работают сумма, сортировка и фильтр.
 */

/** @typedef {{header:string, width?:number, type?:'text'|'money'|'int'|'date'}} Column */

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // управляющие символы недопустимы в XML
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** Буквенное имя столбца - 0 -> A, 26 -> AA. */
function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// индексы стилей ячеек (cellXfs в styles.xml)
const ST = { title: 1, subtitle: 2, head: 3, text: 4, money: 5, totalText: 6, totalMoney: 7, int: 8, date: 9 };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\\-#,##0.00"/><numFmt numFmtId="165" formatCode="dd.mm.yyyy"/></numFmts>
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="15"/><color rgb="FF1C2128"/><name val="Calibri"/><family val="2"/></font>
<font><i/><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDE5B1C"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFDEBDD"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD9D9D9"/></left><right style="thin"><color rgb="FFD9D9D9"/></right><top style="thin"><color rgb="FFD9D9D9"/></top><bottom style="thin"><color rgb="FFD9D9D9"/></bottom><diagonal/></border>
<border><left style="thin"><color rgb="FFD9D9D9"/></left><right style="thin"><color rgb="FFD9D9D9"/></right><top style="medium"><color rgb="FFDE5B1C"/></top><bottom style="thin"><color rgb="FFD9D9D9"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="4" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="4" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Обычный" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const DAY_MS = 24 * 60 * 60 * 1000;
// номер дня 01.01.1970 в системе дат Excel 1900
const EXCEL_UNIX_EPOCH = 25569;

/** Дата 'ГГГГ-ММ-ДД' -> порядковый номер дня Excel (система 1900). */
function excelDate(value) {
  const ms = Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms / DAY_MS + EXCEL_UNIX_EPOCH;
}

/** Ячейка листа. Деньги из копеек переводятся в рубли. */
function cell(ref, value, type, style) {
  if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${style}"/>`;
  if (type === 'money') return `<c r="${ref}" s="${style}"><v>${(Number(value) / 100).toFixed(2)}</v></c>`;
  if (type === 'int') return `<c r="${ref}" s="${style}"><v>${Number(value)}</v></c>`;
  if (type === 'date') {
    const serial = excelDate(value);
    if (serial !== null) return `<c r="${ref}" s="${style}"><v>${serial}</v></c>`;
  }
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

const STYLE_OF = { money: ST.money, int: ST.int, date: ST.date, text: ST.text };

/** Строки листа - заголовок, подзаголовок, шапка, данные и «Итого». */
function sheetRows({ title, subtitle, columns, rows, total, headRow }) {
  const lines = [];
  lines.push(`<row r="1" ht="22" customHeight="1">${cell('A1', title, 'text', ST.title)}</row>`);
  if (subtitle) lines.push(`<row r="2">${cell('A2', subtitle, 'text', ST.subtitle)}</row>`);
  lines.push(
    `<row r="${headRow}" ht="30" customHeight="1">${columns.map((c, i) => cell(`${colName(i)}${headRow}`, c.header, 'text', ST.head)).join('')}</row>`
  );
  let r = headRow;
  for (const row of rows) {
    r += 1;
    lines.push(
      `<row r="${r}">${columns.map((c, i) => cell(`${colName(i)}${r}`, row[i], c.type ?? 'text', STYLE_OF[c.type ?? 'text'])).join('')}</row>`
    );
  }
  const lastData = r;
  if (total) {
    r += 1;
    lines.push(
      `<row r="${r}">${columns
        .map((c, i) =>
          cell(`${colName(i)}${r}`, total[i], c.type ?? 'text', c.type === 'money' ? ST.totalMoney : ST.totalText)
        )
        .join('')}</row>`
    );
  }
  return { xml: lines.join(''), lastData, lastRow: r };
}

/** XML листа - ширины столбцов, закреплённая шапка, автофильтр и печать по ширине страницы. */
function worksheetXml({ title, columns, hasRows, headRow, last, body }) {
  const cols = columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 16}" customWidth="1"/>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${last}${body.lastRow}"/>
<sheetViews><sheetView workbookViewId="0" zoomScale="110" zoomScaleNormal="110"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headRow + 1}" sqref="A${headRow + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${body.xml}</sheetData>
${hasRows ? `<autoFilter ref="A${headRow}:${last}${body.lastData}"/>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;L${esc(title)}&amp;RСтраница &amp;P из &amp;N</oddFooter></headerFooter>
</worksheet>`;
}

/**
 * Собирает книгу Excel с одним листом.
 * @param {{title:string, subtitle?:string, sheet?:string, columns:Column[], rows:Array<Array<unknown>>, total?:Array<unknown>|null}} p
 *   суммы (type 'money') в копейках, даты 'ГГГГ-ММ-ДД'
 * @returns {Buffer}
 */
export function buildXlsx({ title, subtitle = '', sheet = 'Отчёт', columns, rows, total = null }) {
  const last = colName(columns.length - 1);
  const headRow = subtitle ? 4 : 3;
  const hasRows = rows.length > 0;
  const body = sheetRows({ title, subtitle, columns, rows, total, headRow });
  const { lastData } = body;
  const sheetXml = worksheetXml({ title, columns, hasRows, headRow, last, body });
  const sheetName = esc(sheet.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const parts = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>ТалерБанк</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${hasRows ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName}'!$A$${headRow}:$${last}$${lastData}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'${sheetName}'!$${headRow}:$${headRow}</definedName></definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
    'xl/worksheets/sheet1.xml': sheetXml
  };
  return zip(parts);
}

// ---------- ZIP (метод deflate, без шифрования) ----------

const LOCAL_HEADER_SIG = 0x04034b50;
const CENTRAL_HEADER_SIG = 0x02014b50;
const END_OF_DIR_SIG = 0x06054b50;
const ZIP_VERSION = 20; // 2.0 - минимальная версия с deflate
const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
const DOS_TIME_1980 = 0x00210000; // время и дата файла 01.01.1980 00:00

// CRC-32 по таблице (полином 0xEDB88320) - ZIP хранит контрольную сумму каждого файла
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** Контрольная сумма для zip-архива. */
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {Record<string,string>} files имя -> текст */
function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const packed = deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(LOCAL_HEADER_SIG, 0);
    head.writeUInt16LE(ZIP_VERSION, 4);
    head.writeUInt16LE(UTF8_NAMES, 6);
    head.writeUInt16LE(DEFLATE, 8);
    head.writeUInt32LE(DOS_TIME_1980, 10);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    local.push(head, nameBuf, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(CENTRAL_HEADER_SIG, 0);
    dir.writeUInt16LE(ZIP_VERSION, 4);
    dir.writeUInt16LE(ZIP_VERSION, 6);
    dir.writeUInt16LE(UTF8_NAMES, 8);
    dir.writeUInt16LE(DEFLATE, 10);
    dir.writeUInt32LE(DOS_TIME_1980, 12);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_DIR_SIG, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dirBuf, end]);
}

/** MIME-тип файла Excel. */
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
