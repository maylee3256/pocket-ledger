/**
 * 金額的純函式。資料一律存整數（最小單位），只在顯示時換算，
 * 避免 0.1 + 0.2 這類浮點誤差累積進帳目。
 */

/** 各幣別的小數位數；沒列到的預設 2 位 */
const MINOR_UNIT_DIGITS: Record<string, number> = {
  TWD: 0,
  JPY: 0,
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
