// Отправка файлов из контроллеров - заголовки типа и имени файла в одном месте.
// Содержимое файлов собирают представления (*.view.js), контроллер только отдаёт результат.

// Документ PDF (pdfkit) открывается в браузере.
export function sendPdf(res, doc, filename) {
  res.type('application/pdf').set('Content-Disposition', `inline; filename="${filename}"`);
  doc.pipe(res);
  doc.end();
}

// Файл для сохранения (Excel, CSV).
// type - MIME-тип
export function sendDownload(res, type, filename, body) {
  res.type(type).set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
}
