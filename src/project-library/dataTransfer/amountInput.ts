/**
 * 記帳表單的自訂數字鍵盤：「按鍵 → 輸入字串 → 整數金額」的純函式。
 *
 * 鍵盤只負責送出按鍵，狀態一律是字串（例如 "120"、"3.5"），存檔前才換成整數最小單位，
 * 這樣顯示時可以保留使用者打到一半的樣子（"3." 不會被吃掉），也不會碰到浮點數。
 *
 * T02 鍵盤計算機會在同一個字串裡加入 + − × ÷：到時新增運算子按鍵、讓 applyAmountKey 的
 * 數字規則只套用在「最後一個運算元」（lastOperand），並在 amountFromInput 前先算出結果即可。
 */
import type { CurrencyCode } from "../interface/ledger";
import { minorDigits, parseAmount } from "./money";

export type AmountDigitKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
/** 會改變輸入字串的按鍵；確認鍵屬於表單動作，不在這裡 */
export type AmountInputKey = AmountDigitKey | "." | "backspace" | "clear";

/**
 * 整數部分最多幾位。12 位（TWD 可到 9999 億）遠超個人記帳所需，
 * 換成最小單位後仍在 Number.MAX_SAFE_INTEGER 內，不會失去精度。
 */
export const AMOUNT_MAX_INTEGER_DIGITS = 12;

export function allowsDecimal(currency: CurrencyCode): boolean {
  return minorDigits(currency) > 0;
}

/** 目前正在輸入的運算元。T01 只有一個數字，就是整個字串；T02 加運算子後改成取最後一段 */
export function lastOperand(input: string): string {
  return input;
}

/** 套用一個按鍵，回傳新的輸入字串；不合法的按鍵（例如 TWD 按小數點）原樣回傳 */
export function applyAmountKey(input: string, key: AmountInputKey, currency: CurrencyCode): string {
  if (key === "clear") return "";
  if (key === "backspace") return input.slice(0, -1);

  const operand = lastOperand(input);
  const head = input.slice(0, input.length - operand.length);
  const [intPart, fracPart] = operand.split(".");

  if (key === ".") {
    if (!allowsDecimal(currency) || fracPart !== undefined) return input;
    // 直接按小數點視為 0.
    return head + (operand === "" ? "0." : `${operand}.`);
  }

  if (fracPart !== undefined) {
    if (fracPart.length >= minorDigits(currency)) return input;
    return input + key;
  }
  // 不留前導 0：「0」之後按 5 變「5」，連按 0 仍是「0」
  if (intPart === "0") return head + key;
  if (intPart.length >= AMOUNT_MAX_INTEGER_DIGITS) return input;
  return input + key;
}

/**
 * 切換幣別（換帳戶）時整理輸入：新幣別不允許的小數位數直接截掉，
 * 例如從 USD 的 "3.50" 換到 TWD 變成 "3"。
 */
export function normalizeAmountInput(input: string, currency: CurrencyCode): string {
  const [intPart, fracPart] = input.split(".");
  if (fracPart === undefined) return input;
  const digits = minorDigits(currency);
  if (digits === 0) return intPart;
  return `${intPart}.${fracPart.slice(0, digits)}`;
}

/**
 * 輸入字串 → 整數最小單位。結尾的小數點（"12."）視為 12；空字串、0 或不合法回 null，
 * 交易金額必須是正整數（ledgerIntegrity.ts 也會再擋一次）。
 */
export function amountFromInput(input: string, currency: CurrencyCode): number | null {
  const trimmed = input.endsWith(".") ? input.slice(0, -1) : input;
  if (trimmed === "") return null;
  const amount = parseAmount(trimmed, currency);
  if (amount === null || amount <= 0 || !Number.isSafeInteger(amount)) return null;
  return amount;
}

/** 整數最小單位 → 鍵盤輸入字串（編輯既有交易用），例如 1250 USD → "12.5"，不補多餘的 0 */
export function amountToInput(amount: number, currency: CurrencyCode): string {
  if (amount <= 0) return "";
  const digits = minorDigits(currency);
  if (digits === 0) return String(amount);
  const unit = 10 ** digits;
  const frac = String(amount % unit)
    .padStart(digits, "0")
    .replace(/0+$/, "");
  const int = Math.floor(amount / unit);
  return frac === "" ? String(int) : `${int}.${frac}`;
}

/** 顯示用：整數部分加千分位，保留使用者打到一半的小數，例如 "1234.5" → "1,234.5"；空字串顯示 "0" */
export function displayAmountInput(input: string): string {
  if (input === "") return "0";
  const [intPart, fracPart] = input.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fracPart === undefined ? grouped : `${grouped}.${fracPart}`;
}
