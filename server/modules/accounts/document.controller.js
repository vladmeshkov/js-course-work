import { XLSX_TYPE } from '../../shared/xlsx.js';
import { sendDownload, sendPdf } from '../../shared/respond.js';
import * as statementService from './statement.service.js';
import * as paymentService from '../payments/payment.service.js';
import * as accountService from './account.service.js';
import * as view from './document.view.js';

const period = (req) => ({ from: req.query.from, to: req.query.to });

/** Выписка за период в JSON: сама выписка и все счета клиента (для переключения между ними). Отбор по виду операций делает клиент. */
export async function statement(req, res) {
  const { client, ...data } = await statementService.getStatement(req.user.id, Number(req.params.id), period(req));
  res.json({ statement: data, accounts: await accountService.listForClient(client.id) });
}

export async function statementXlsx(req, res) {
  const s = await statementService.getStatement(req.user.id, Number(req.params.id), period(req));
  sendDownload(res, XLSX_TYPE, `vypiska-${s.from}-${s.to}.xlsx`, view.statementXlsx(s));
}

export async function statementPdf(req, res) {
  const s = await statementService.getStatement(req.user.id, Number(req.params.id), period(req));
  sendPdf(res, view.statementPdf(s), `vypiska-${s.to}.pdf`);
}

export async function certificatePdf(req, res) {
  const c = await statementService.getCertificate(req.user.id, Number(req.params.id));
  sendPdf(res, view.certificatePdf(c), `spravka-${c.date}.pdf`);
}

export async function receiptPdf(req, res) {
  const r = await paymentService.getReceipt(req.user.id, Number(req.params.id));
  sendPdf(res, view.receiptPdf(r), `kvitanciya-${r.id}.pdf`);
}
