/**
 * 金額的純函式。資料一律存整數（最小單位），只在顯示時換算，
 * 避免 0.1 + 0.2 這類浮點誤差累積進帳目。
 */

/** 各幣別的小數位數；沒列到的預設 2 位 */
const MINOR_UNIT_DIGITS: Record<string, number> = {
  TWD: 0,
  JPY: 0,
  KRW: 0,
  USD: 2,
};

export function minorDigits(currency: string): number {
  return MINOR_UNIT_DIGITS[currency] ?? 2;
}

/** 使用者輸入的字串（可含千分位逗號）→ 整數金額；無效輸入回 null */
export function parseAmount(input: string, currency = "TWD"): number | null {
  const cleaned = input.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const digits = minorDigits(currency);
  const [intPart, fracPart = ""] = cleaned.split(".");
  if (fracPart.length > digits) return null;
  return Number(intPart + fracPart.padEnd(digits, "0"));
}

/** 整數金額 → 顯示字串，例如 123456 TWD → "$123,456" */
export function formatAmount(amount: number, currency = "TWD"): string {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount / 10 ** digits);
}

/** 隱藏金額（S03）時取代數字的記號 */
export const MASKED_AMOUNT = "***";

/**
 * 隱藏時的金額文字：只留幣別符號，數字、千分位、小數點與正負號全換成 `***`，
 * 例如 -123456 TWD → "$***"、100 USD → "US$***"。
 * 正負號也拿掉，因為「淨資產是負的」本身就是想藏的資訊。
 */
export function maskAmount(currency = "TWD"): string {
  const digits = minorDigits(currency);
  const parts = new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).formatToParts(0);
  let out = "";
  let masked = false;
  for (const p of parts) {
    if (p.type === "currency" || p.type === "literal") {
      out += p.value;
    } else if (!masked) {
      // 數字部分（integer/group/decimal/fraction）只輸出一次 ***
      out += MASKED_AMOUNT;
      masked = true;
    }
  }
  return out.trim();
}

/**
 * 給使用者看的金額文字（toast、aria-label、title、圖表標籤等非 React 情境）。
 * `hidden` 必填，呼叫端一定要從 useHideAmounts() 取得目前狀態，不能自己假設。
 * React 畫面請直接用 components/Money。
 */
export function formatAmountForDisplay(
  amount: number,
  currency: string | undefined,
  hidden: boolean,
): string {
  const c = currency ?? "TWD";
  return hidden ? maskAmount(c) : formatAmount(amount, c);
}

/**
 * 窄格子用的縮寫金額（L03 月曆每格約 50px 寬）：不帶幣別符號、只取整數，最長 6 個字。
 * 未滿 10 萬照常加千分位（"99,999"，日常金額看得到確切數字），10 萬起用「萬」（"12.3萬"、"123萬"、"1,235萬"），
 * 1 億起用「億」。小數只留一位、0.5 進位、去掉 ".0"。
 * 不用 Intl 的 notation: "compact"：各瀏覽器的 ICU 版本輸出不一，測試鎖不住。
 * 捨入全用整數運算（不經浮點除法），像 199,950 這種剛好 .5 的值才會穩定進位。
 */
export function formatCompactAmount(amount: number, currency = "TWD"): string {
  const sign = amount < 0 ? "-" : "";
  // 先四捨五入到整數主單位（TWD 本來就是整數；USD 等去掉角分）
  const units = roundDiv(Math.abs(amount), 10 ** minorDigits(currency));
  if (units < 100_000) return sign + groupThousands(units);
  // 換成「萬」後若四捨五入會到 1 萬萬，就改用億（例如 99,996,000 → "1億"，不是 "10,000萬"）
  if (roundDiv(units, 10_000) < 10_000) return sign + scaled(units, 10_000, "萬");
  return sign + scaled(units, 100_000_000, "億");
}

/** 非負整數 a / b 四捨五入 */
function roundDiv(a: number, b: number): number {
  return Math.floor((a * 2 + b) / (b * 2));
}

/** units / divisor：結果 100 以下留一位小數（"12.3萬"），100 以上取整數（"123萬"） */
function scaled(units: number, divisor: number, unit: string): string {
  const tenths = roundDiv(units * 10, divisor);
  if (tenths >= 1000) return `${groupThousands(roundDiv(units, divisor))}${unit}`;
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return `${whole}${frac ? `.${frac}` : ""}${unit}`;
}

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** formatCompactAmount 的顯示版：隱藏金額（S03）時只輸出 `***`（縮寫本來就不帶幣別符號） */
export function formatCompactAmountForDisplay(
  amount: number,
  currency: string | undefined,
  hidden: boolean,
): string {
  return hidden ? MASKED_AMOUNT : formatCompactAmount(amount, currency ?? "TWD");
}
