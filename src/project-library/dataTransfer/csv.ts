/**
 * CSV 的通用純函式（RFC 4180）。D03 匯出用 toCsv，D04 匯入可直接用 parseCsv。
 */

/** Excel（尤其 Windows 版）靠 BOM 判斷 UTF-8，沒有 BOM 中文會亂碼 */
export const UTF8_BOM = "﻿";
export const CSV_MIME = "text/csv";

/** 含逗號、雙引號、換行或前後空白時用雙引號包住，內部雙引號重複一次 */
export function escapeCsvField(value: string): string {
  return /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** 二維字串陣列 → CSV 文字：UTF-8 BOM、CRLF 換行（Excel 與 RFC 4180 的慣例），最後一列也有換行 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return UTF8_BOM + rows.map((row) => row.map(escapeCsvField).join(",") + "\r\n").join("");
}

/**
 * CSV 文字 → 二維字串陣列。接受 CRLF 或 LF、引號內的逗號與換行、開頭的 BOM；
 * 結尾的空行會略過。引號沒有關閉時丟錯，避免把壞檔默默讀成少幾筆。
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = text.startsWith(UTF8_BOM) ? 1 : 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === ",") {
      endField();
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error("CSV 格式錯誤：引號沒有關閉");
  if (field !== "" || row.length > 0) endRow();
  return rows;
}
