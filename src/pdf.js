// Renders a challan as an A4 PDF that reproduces the printed challan book page.
const path = require('path');
const PDFDocument = require('pdfkit');

const ASSETS = path.join(__dirname, '..', 'assets');
const SEAL = path.join(ASSETS, 'seal.png');
const LOGO = path.join(ASSETS, 'logo-mark.png'); // trimmed from mainlogo.png by scripts/prepare-logo.js

const COPY_LABELS = {
  original: 'ORIGINAL COPY',
  duplicate: 'DUPLICATE COPY',
};

// Page geometry (A4, points)
const L = 36;
const R = 559;
const COL_SNO = 64;
const COL_ITEM = 142;    // Ticket ID / Location sits between S.No. and here
const COL_MODEL = 238;   // product description sub-columns: Item | Model | Serial No.
const COL_SERIAL = 350;
const COL_QTY = 491;
const TABLE_TOP = 232;
const HEAD_H = 40;
const TABLE_BOTTOM = 690;
const CELL_PAD = 5;
const TOTAL_H = 24;      // "TOTAL" row at the foot of the table
const TOTAL_TOP = TABLE_BOTTOM - TOTAL_H;

function fmtDate(d) {
  const dt = new Date(d);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${dt.getFullYear()}`;
}

/** Challan numbers are shown zero-padded to 5 digits: 1 -> 00001 */
const fmtNo = (n) => String(n).padStart(5, '0');

function drawLogo(doc) {
  // Company "M" mark (colour logo from assets/mainlogo.png, straightened)
  const nameW = 168;
  doc.image(LOGO, L, 16, { fit: [nameW, 74], align: 'center', valign: 'bottom' });

  // Company name, straight, centred under the mark
  const name = 'M INTERGRAPH SYSTEMS P LTD.';
  let size = 12;
  doc.font('Helvetica-Bold').fillColor('#111');
  while (size > 8 && doc.fontSize(size).widthOfString(name) > nameW) size -= 0.25;
  const tw = doc.widthOfString(name);
  doc.text(name, L + (nameW - tw) / 2, 98, { lineBreak: false });
}

function drawHeader(doc, challan, copy) {
  drawLogo(doc);

  // Copy marker
  const label = COPY_LABELS[copy];
  doc.font('Helvetica-Bold').fontSize(8.5);
  const lw = doc.widthOfString(label) + 16;
  const lx = 250 - lw / 2;
  doc.roundedRect(lx, 30, lw, 17, 3).lineWidth(0.9).stroke('#111');
  doc.fillColor('#111').text(label, lx, 35, { width: lw, align: 'center', characterSpacing: 0.6 });

  doc.font('Helvetica-Bold').fontSize(17).text('e-CHALLAN', 214, 92, { lineBreak: false });

  // Address block (right aligned, bold lead-ins as in the book)
  const lines = [
    [['HO : ', true], ['A-99, DDA Shed, Upper Ground Floor,', false]],
    [['Okhla Industrial Area, Phase-II, New Delhi-110020', false]],
    [['Tel. : Service Desk : 91-11-41315532, 41315031/34', false]],
    [['Branch Office : ', true], ['B-18, Gitanjali Tower Ajmer Road,', false]],
    [['Jaipur (RAJ)-302001. Tel. : 0141-4034106', false]],
    [['e-mail : servicedesk@mintergraph.com', false]],
  ];
  const fs_ = 9.2;
  let y = 24;
  for (const parts of lines) {
    let w = 0;
    for (const [t, b] of parts) w += doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs_).widthOfString(t);
    let x = R - w;
    for (const [t, b] of parts) {
      doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs_).text(t, x, y, { lineBreak: false });
      x += doc.widthOfString(t);
    }
    y += 14.5;
  }

  // Party (M/s) box
  const boxTop = 128, boxBottom = 210;
  doc.lineWidth(1.3).rect(L, boxTop, 258, boxBottom - boxTop).stroke('#111');
  const dotted = [150, 175, 200];
  doc.save().lineWidth(0.8).dash(0.8, { space: 2 });
  for (const dy of dotted) doc.moveTo(L + 6, dy).lineTo(L + 250, dy).stroke('#333');
  doc.restore();
  doc.font('Helvetica').fontSize(8.5).fillColor('#111').text('M/s.', L + 6, dotted[0] - 9, { lineBreak: false });

  const fitLine = (text, x, baseY, maxW, size, bold) => {
    let s = size;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
    while (s > 6.5 && doc.fontSize(s).widthOfString(text) > maxW) s -= 0.5;
    doc.fontSize(s).text(text, x, baseY - s - 1, { width: maxW, lineBreak: false, ellipsis: true });
  };
  fitLine(challan.partyName || '', L + 26, dotted[0], 224, 11, true);
  fitLine(challan.address1 || '', L + 8, dotted[1], 242, 10, false);
  fitLine(challan.address2 || '', L + 8, dotted[2], 242, 10, false);

  // Challan No. / Date box
  const bx = 302;
  doc.lineWidth(1.3).rect(bx, boxTop, R - bx, boxBottom - boxTop).stroke('#111');
  doc.moveTo(bx, 167).lineTo(R, 167).stroke('#111');
  doc.font('Helvetica-Bold').fontSize(10).text('Challan No. :', bx + 6, boxTop + 6, { lineBreak: false });
  doc.font('Courier-Bold').fontSize(21)
    .text(fmtNo(challan.challanNo), bx + 92, boxTop + 15, { lineBreak: false, characterSpacing: 2 });
  doc.font('Helvetica-Bold').fontSize(10).text('Date :', bx + 6, 182, { lineBreak: false });
  doc.font('Helvetica').fontSize(12).text(fmtDate(challan.date), bx + 46, 181, { lineBreak: false });

  doc.font('Helvetica-Bold').fontSize(10.5)
    .text('Please receive the following material in good condition.', L, 217, { lineBreak: false });
}

/** subBottom: where the Ticket/Item/Model/Serial lines stop; bodyBottom: where the S.No. line stops. */
function drawTableFrame(doc, bottom, subBottom = bottom, bodyBottom = bottom) {
  const midY = TABLE_TOP + HEAD_H / 2; // line between "PRODUCT DESCRIPTION" and its sub-headings
  doc.lineWidth(1.3).strokeColor('#111');
  doc.rect(L, TABLE_TOP, R - L, bottom - TABLE_TOP).stroke();
  doc.moveTo(L, TABLE_TOP + HEAD_H).lineTo(R, TABLE_TOP + HEAD_H).stroke();
  doc.moveTo(COL_SNO, TABLE_TOP).lineTo(COL_SNO, bodyBottom).stroke();
  doc.moveTo(COL_QTY, TABLE_TOP).lineTo(COL_QTY, bottom).stroke();
  // Product description split into Item | Model | Serial No.
  doc.moveTo(COL_ITEM, TABLE_TOP).lineTo(COL_ITEM, subBottom).stroke();
  doc.lineWidth(0.9);
  doc.moveTo(COL_ITEM, midY).lineTo(COL_QTY, midY).stroke();
  doc.moveTo(COL_MODEL, midY).lineTo(COL_MODEL, subBottom).stroke();
  doc.moveTo(COL_SERIAL, midY).lineTo(COL_SERIAL, subBottom).stroke();
  doc.lineWidth(1.3);

  doc.fillColor('#111');
  doc.font('Helvetica-Bold').fontSize(8).text('S.No.', L, TABLE_TOP + HEAD_H / 2 - 4, { width: COL_SNO - L, align: 'center' });
  doc.fontSize(9.5).text('TICKET ID /\nLOCATION', COL_SNO, TABLE_TOP + HEAD_H / 2 - 10, { width: COL_ITEM - COL_SNO, align: 'center' });
  doc.fontSize(11.5)
    .text('PRODUCT DESCRIPTION', COL_ITEM, TABLE_TOP + 5, { width: COL_QTY - COL_ITEM, align: 'center' })
    .fontSize(10.5).text('QUANTITY', COL_QTY, TABLE_TOP + HEAD_H / 2 - 4, { width: R - COL_QTY, align: 'center' });
  doc.fontSize(9.5)
    .text('ITEM', COL_ITEM, midY + 5, { width: COL_MODEL - COL_ITEM, align: 'center' })
    .text('MODEL', COL_MODEL, midY + 5, { width: COL_SERIAL - COL_MODEL, align: 'center' })
    .text('SERIAL NO.', COL_SERIAL, midY + 5, { width: COL_QTY - COL_SERIAL, align: 'center' });
}

function drawFooter(doc, pageNo, pageCount, createdBy) {
  doc.fillColor('#111').font('Helvetica').fontSize(11.5)
    .text('Goods once sold will not be taken back.', L, TABLE_BOTTOM + 12, { lineBreak: false });

  const forTxt = 'For ';
  const coTxt = 'M INTERGRAPH SYSTEMS PVT. LTD.';
  const forW = doc.font('Helvetica').fontSize(11.5).widthOfString(forTxt);
  const coW = doc.font('Helvetica-Bold').fontSize(11.5).widthOfString(coTxt);
  const w = forW + coW;
  const fx = R - w;
  const SIGN_Y = 804; // "Receiver's Signature" and "For M INTERGRAPH ..." share this line

  // Company seal sits above the "For ..." line
  const seal = 90;
  doc.image(SEAL, fx + (w - seal) / 2, SIGN_Y - seal - 6, { width: seal, height: seal });

  doc.fillColor('#111');
  doc.font('Helvetica').fontSize(11.5).text(forTxt, fx, SIGN_Y, { lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(11.5).text(coTxt, fx + forW, SIGN_Y, { lineBreak: false });

  doc.font('Helvetica').fontSize(11.5).text("Receiver's Signature", L + 12, SIGN_Y, { lineBreak: false });

  // Challans made before user accounts existed have no creator
  if (createdBy) {
    doc.font('Helvetica').fontSize(9).fillColor('#111');
    let text = `Created by: ${createdBy}`;
    while (doc.widthOfString(text) > 235) text = `${text.replace(/…$/, '').slice(0, -1)}…`;
    doc.text(text, R - doc.widthOfString(text), SIGN_Y + 17, { lineBreak: false });
  }

  if (pageCount > 1) {
    doc.font('Helvetica').fontSize(7.5).fillColor('#555')
      .text(`Page ${pageNo} of ${pageCount}`, 0, 826, { width: 595.28, align: 'center' });
  }
}

const DESC_W = COL_QTY - COL_SNO - 2 * CELL_PAD;
const BODY_FS = 10.5;
const SERIAL_FS = 9;
const NOTE_RED = '#c00000';
const NOTE_FS = 10;
const NOTE_MAX_H = 64;

// Older challans may carry extra serials in an array; print them underneath
const extraSerialLine = (it) =>
  it.serials && it.serials.length ? `S/N: ${it.serials.join(', ')}` : '';

/** Row cells: Ticket ID / Location | Item | Model | Serial No. (serial in black bold). */
const SN_FS = 11;             // serial number: a little larger and bold
const cellW = (a, b) => b - a - 2 * CELL_PAD;

/** Sets the font, shrinking it (to 7.5pt at most) so the longest word fits on one line. */
function fitFont(doc, text, width, size, font = 'Helvetica', spacing = 0) {
  const words = String(text).split(/\s+/);
  let s = size;
  doc.font(font).fontSize(s);
  while (s > 7.5 && words.some((w) => doc.widthOfString(w, { characterSpacing: spacing }) > width)) doc.fontSize(s -= 0.25);
  return doc;
}

const SN_SPACING = 0.2;
const SN_W = cellW(COL_SERIAL, COL_QTY) - 4;
const TEXT_CELLS = [ // field, left, right
  ['ticketLocation', COL_SNO, COL_ITEM],
  ['itemName', COL_ITEM, COL_MODEL],
  ['model', COL_MODEL, COL_SERIAL],
];

function serialText(it) {
  return it.description || '';
}

function descHeight(doc, it) {
  const heights = TEXT_CELLS.map(([field, a, b]) => {
    const text = it[field] || '-';
    return fitFont(doc, text, cellW(a, b), BODY_FS).heightOfString(text, { width: cellW(a, b) });
  });
  const sn = serialText(it) || '-';
  let hs = fitFont(doc, sn, SN_W, SN_FS, 'Helvetica-Bold', SN_SPACING).heightOfString(sn, { width: SN_W, characterSpacing: SN_SPACING });
  const extra = extraSerialLine(it);
  if (extra) hs += 2 + doc.font('Helvetica').fontSize(SERIAL_FS).heightOfString(extra, { width: cellW(COL_SERIAL, COL_QTY) });
  return Math.max(...heights, hs);
}

function drawDesc(doc, it, y) {
  doc.fillColor('#111');
  for (const [field, a, b] of TEXT_CELLS) {
    const text = it[field] || '';
    if (text) fitFont(doc, text, cellW(a, b), BODY_FS).text(text, a + CELL_PAD, y, { width: cellW(a, b) });
  }

  const sn = serialText(it);
  let sy = y;
  if (sn) {
    const opts = { width: SN_W, characterSpacing: SN_SPACING };
    const h = fitFont(doc, sn, SN_W, SN_FS, 'Helvetica-Bold', SN_SPACING).heightOfString(sn, opts);
    doc.fillColor('#000').text(sn, COL_SERIAL + CELL_PAD, y - 0.5, opts);
    sy = y + h + 2;
  }
  const extra = extraSerialLine(it);
  if (extra) doc.font('Helvetica').fontSize(SERIAL_FS).fillColor('#222').text(extra, COL_SERIAL + CELL_PAD, sy, { width: cellW(COL_SERIAL, COL_QTY) });
  doc.font('Helvetica').fontSize(BODY_FS).fillColor('#111');
}

/** Height of the red note box (0 when there is no note). It spans the Ticket to Serial No. columns. */
function noteBlockHeight(doc, note) {
  if (!note) return 0;
  doc.font('Helvetica-Bold').fontSize(NOTE_FS);
  const h = doc.heightOfString(`NOTE: ${note}`, { width: DESC_W - 12 });
  return Math.min(h, NOTE_MAX_H) + 10;
}

/** Total quantity across all rows (a blank or non-numeric quantity counts as 1, as in the app). */
function totalQty(items) {
  return items.reduce((s, it) => s + (Number(it.quantity) || 1), 0);
}

function drawTotalRow(doc, total) {
  doc.lineWidth(1.3).strokeColor('#111').moveTo(L, TOTAL_TOP).lineTo(R, TOTAL_TOP).stroke();
  const ty = TOTAL_TOP + (TOTAL_H - 11) / 2 + 1;
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(11)
    .text('TOTAL ITEMS', L, ty, { width: COL_QTY - L - 2 * CELL_PAD, align: 'right', lineBreak: false })
    .text(String(total), COL_QTY + CELL_PAD, ty, { width: R - COL_QTY - 2 * CELL_PAD, align: 'center', lineBreak: false });
}

function drawNote(doc, note, h, bottom = TABLE_BOTTOM) {
  const x = COL_SNO + CELL_PAD, w = DESC_W;
  const top = bottom - CELL_PAD - h;
  doc.save().rect(x, top, w, h).fill('#fdecec').restore();
  doc.lineWidth(1.1).rect(x, top, w, h).stroke(NOTE_RED);
  doc.fillColor(NOTE_RED).fontSize(NOTE_FS)
    .font('Helvetica-Bold').text('NOTE: ', x + 6, top + 5, { width: w - 12, height: h - 7, continued: true, ellipsis: true })
    .font('Helvetica').text(note);
  doc.fillColor('#111').lineWidth(1.3);
}

/** Splits items into pages based on the wrapped height of each row. */
function paginate(doc, items, rowsBottom) {
  const avail = rowsBottom - (TABLE_TOP + HEAD_H) - CELL_PAD;
  const pages = [[]];
  let used = 0;
  items.forEach((it, i) => {
    const descH = descHeight(doc, it);
    const qtyH = doc.font('Helvetica').fontSize(BODY_FS).heightOfString(it.quantity, { width: R - COL_QTY - 2 * CELL_PAD });
    const h = Math.max(descH, qtyH) + 11;
    if (used + h > avail && pages[pages.length - 1].length) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push({ ...it, sno: i + 1, h });
    used += h;
  });
  return pages;
}

function drawCopy(doc, challan, copy, pages, note, noteH, total) {
  pages.forEach((rows, pi) => {
    const last = pi === pages.length - 1;
    // The total row is only drawn on the last page; the space is reserved on every page
    const bodyBottom = last ? TOTAL_TOP : TABLE_BOTTOM;
    doc.addPage();
    drawHeader(doc, challan, copy);
    drawTableFrame(doc, TABLE_BOTTOM, noteH ? TOTAL_TOP - CELL_PAD - noteH : bodyBottom, bodyBottom);
    if (last) drawTotalRow(doc, total);
    let y = TABLE_TOP + HEAD_H + CELL_PAD + 2;
    for (const r of rows) {
      doc.fillColor('#111').font('Helvetica').fontSize(BODY_FS);
      doc.text(String(r.sno), L, y, { width: COL_SNO - L, align: 'center' });
      drawDesc(doc, r, y);
      doc.text(r.quantity, COL_QTY + CELL_PAD, y, { width: R - COL_QTY - 2 * CELL_PAD, align: 'center' });
      y += r.h;
    }
    if (noteH) drawNote(doc, note, noteH, TOTAL_TOP);
    drawFooter(doc, pi + 1, pages.length, challan.createdBy?.name);
  });
}

/**
 * Writes the challan PDF to a stream: the Original Copy followed by the
 * Duplicate Copy, in one file. Pass `copies` to render only some of them.
 */
function renderChallan(challan, stream, copies = Object.keys(COPY_LABELS)) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: `E-Challan ${fmtNo(challan.challanNo)}`,
      Author: 'M Intergraph Systems Pvt. Ltd.',
    },
  });
  doc.pipe(stream);

  const note = (challan.note || '').trim();
  const noteH = noteBlockHeight(doc, note);
  // Item rows stop above the note, which sits at the bottom of the description column
  // and above the total row.
  const rowsBottom = TOTAL_TOP - (noteH ? noteH + CELL_PAD + 4 : 0);
  const items = challan.items || [];
  const pages = paginate(doc, items, rowsBottom);

  for (const copy of copies) drawCopy(doc, challan, copy, pages, note, noteH, totalQty(items));

  doc.end();
  return doc;
}

module.exports = { renderChallan, COPY_LABELS, fmtDate, fmtNo };
