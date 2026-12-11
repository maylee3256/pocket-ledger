// WCAG 2.x 對比度計算（https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio）。
// 純函式、只吃 #rrggbb，讓色票可以在測試裡驗證，不必開瀏覽器。

/** 解析 #rgb 或 #rrggbb 成 0–255 的 [r, g, b]；格式錯誤直接丟錯，避免色票打錯卻默默通過 */
export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`不是合法的 hex 色碼：${hex}`);
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** sRGB 相對亮度（0 = 黑、1 = 白） */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 兩色對比度，1–21；與參數順序無關 */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG AA 門檻：一般文字 4.5、非文字元件（按鈕外框、圖示）與大字 3 */
export const WCAG_AA = { text: 4.5, nonText: 3 } as const;
