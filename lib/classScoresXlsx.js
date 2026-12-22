import ExcelJS from "exceljs";

// Excel file of the class score table, laid out like the centre's sheet:
// title, then per test "SỐ CÂU ĐÚNG/40" (Listening, Reading) and
// "BAND ĐIỂM" (Listening, Reading, Writing, Speaking). Cells without data
// (paper test, not taken, Writing not graded, Speaking not typed) stay
// empty and yellow, to be filled in by hand.
const NAVY = "FF1F3864", HEAD = "FFDDEBF7", YELLOW = "FFFFFF00";
const thin = { style: "thin", color: { argb: "FF7F7F7F" } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const SK = { listening: "Listening", reading: "Reading", grammar: "Grammar", writing: "Writing", speaking: "Speaking" };

export function countCols(t) { return ["listening", "reading", ...(t.hasGrammar ? ["grammar"] : [])]; }
export const BAND_COLS = ["listening", "reading", "writing", "speaking"];
export function countHeader(t) {
  const m = [t.max.listening, t.max.reading].filter(Boolean);
  const same = m.length && m.every((x) => x === m[0]);
  return `SỐ CÂU ĐÚNG${same ? `/${m[0]}` : ""}`;
}

export async function classScoresWorkbook(table) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Astra";
  const ws = wb.addWorksheet((table.className || "Bang diem").slice(0, 31), { views: [{ state: "frozen", xSplit: 2, ySplit: 4 }] });
  const widths = [6, 28];
  table.tests.forEach((t) => { countCols(t).forEach(() => widths.push(12)); BAND_COLS.forEach(() => widths.push(11)); });
  ws.columns = widths.map((w) => ({ width: w }));
  ws.pageSetup = { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };
  const last = widths.length;

  const style = (cell, { bold = true, fill = HEAD, size = 11, color = NAVY } = {}) => {
    cell.font = { name: "Calibri", bold, size, color: { argb: color } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = border;
    if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
  };

  ws.mergeCells(1, 1, 1, last);
  const title = ws.getCell(1, 1);
  title.value = table.title;
  title.font = { name: "Calibri", bold: true, size: 14, color: { argb: NAVY } };
  title.alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 4, 1); ws.getCell(2, 1).value = "TT";
  ws.mergeCells(2, 2, 4, 2); ws.getCell(2, 2).value = "Student's name";
  let c = 3;
  for (const t of table.tests) {
    const nc = countCols(t).length, nb = BAND_COLS.length;
    ws.mergeCells(2, c, 2, c + nc + nb - 1); ws.getCell(2, c).value = t.title;
    ws.mergeCells(3, c, 3, c + nc - 1); ws.getCell(3, c).value = countHeader(t);
    ws.mergeCells(3, c + nc, 3, c + nc + nb - 1); ws.getCell(3, c + nc).value = "BAND ĐIỂM";
    countCols(t).forEach((k, i) => { ws.getCell(4, c + i).value = SK[k]; });
    BAND_COLS.forEach((k, i) => { ws.getCell(4, c + nc + i).value = SK[k]; });
    c += nc + nb;
  }
  for (let r = 2; r <= 4; r++) for (let col = 1; col <= last; col++) style(ws.getCell(r, col), { fill: r === 2 ? null : HEAD, size: r === 2 ? 13 : 11 });
  ws.getRow(2).height = 24; ws.getRow(3).height = 22; ws.getRow(4).height = 20;

  table.rows.forEach((row, i) => {
    const r = 5 + i;
    ws.getCell(r, 1).value = i + 1;
    ws.getCell(r, 2).value = row.name;
    let col = 3;
    for (const t of table.tests) {
      const cell = row.cells[t.bankId];
      const vals = [...countCols(t).map((k) => cell?.correct[k] ?? null), ...BAND_COLS.map((k) => cell?.band[k] ?? null)];
      vals.forEach((v, j) => {
        const x = ws.getCell(r, col + j);
        if (v !== null && v !== undefined) x.value = v;
        style(x, { fill: v === null || v === undefined ? YELLOW : null, size: 11 });
      });
      col += vals.length;
    }
    style(ws.getCell(r, 1), { fill: null });
    style(ws.getCell(r, 2), { fill: null });
    ws.getCell(r, 2).alignment = { horizontal: "left", vertical: "middle" };
    ws.getRow(r).height = 20;
  });

  const note = 5 + table.rows.length + 1;
  ws.mergeCells(note, 1, note, last);
  ws.getCell(note, 1).value = "Ô vàng: không có dữ liệu trên web (thi giấy, chưa thi, Writing chưa chấm hoặc chưa nhập Speaking) — điền tay. Band Listening / Reading quy đổi từ số câu đúng theo bảng IELTS.";
  ws.getCell(note, 1).font = { name: "Calibri", italic: true, size: 10, color: { argb: "FF595959" } };
  ws.getCell(note, 1).alignment = { wrapText: true, vertical: "top" };
  ws.getRow(note).height = 30;
  return wb.xlsx.writeBuffer();
}
