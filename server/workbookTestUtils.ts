import ExcelJS from "exceljs";

/** Read a worksheet into header-keyed rows (cell values exactly as stored in the .xlsx). */
export function sheetRows(ws: ExcelJS.Worksheet): Record<string, ExcelJS.CellValue>[] {
  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    headers[col] = String(cell.value ?? "");
  });
  const rows: Record<string, ExcelJS.CellValue>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const out: Record<string, ExcelJS.CellValue> = {};
    headers.forEach((h, col) => {
      if (h) out[h] = row.getCell(col).value;
    });
    rows.push(out);
  });
  return rows;
}

export async function loadWorkbook(buffer: ArrayBuffer | Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as ArrayBuffer);
  return wb;
}
