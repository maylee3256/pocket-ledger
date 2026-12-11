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
