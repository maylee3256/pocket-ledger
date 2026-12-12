/**
 * 記帳表單的自訂數字鍵盤：「按鍵 → 輸入字串 → 整數金額」的純函式。
 *
 * 鍵盤只負責送出按鍵，狀態一律是字串（例如 "120"、"3.5"），存檔前才換成整數最小單位，
 * 這樣顯示時可以保留使用者打到一半的樣子（"3." 不會被吃掉），也不會碰到浮點數。
 *
 * T02 鍵盤計算機：同一個字串裡可以有 + - * /（存 ASCII，顯示時才換成 + − × ÷），
 * 例如 "100/3"。數字規則（前導 0、小數位數、整數位數上限）只套用在最後一個運算元；
 * 按確認時由 evaluateAmountInput 算出整數最小單位，規則見該函式。
 */
import type { CurrencyCode } from "../interface/ledger";
import { minorDigits, parseAmount } from "./money";

export type AmountDigitKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
/** 運算子按鍵；輸入字串裡存 ASCII，顯示用 AMOUNT_OPERATOR_SYMBOLS */
export type AmountOperatorKey = "+" | "-" | "*" | "/";
/** 會改變輸入字串的按鍵；確認鍵屬於表單動作，不在這裡 */
export type AmountInputKey = AmountDigitKey | AmountOperatorKey | "." | "backspace" | "clear";

export const AMOUNT_OPERATOR_SYMBOLS: Record<AmountOperatorKey, string> = {
  "+": "+",
  "-": "−",
  "*": "×",
  "/": "÷",
};

const OPERATORS: ReadonlySet<string> = new Set(["+", "-", "*", "/"]);

export function isAmountOperator(key: string): key is AmountOperatorKey {
  return OPERATORS.has(key);
}

/**
 * 整個算式的字元上限。避免連按把字串撐得很長（顯示不下、BigInt 乘到很大）；
 * 個人記帳的算式通常只有幾段，例如 "120*3+85"。
 */
export const AMOUNT_EXPRESSION_MAX_LENGTH = 40;

/**
 * 整數部分最多幾位。12 位（TWD 可到 9999 億）遠超個人記帳所需，
 * 換成最小單位後仍在 Number.MAX_SAFE_INTEGER 內，不會失去精度。
 */
export const AMOUNT_MAX_INTEGER_DIGITS = 12;

export function allowsDecimal(currency: CurrencyCode): boolean {
  return minorDigits(currency) > 0;
}

/** 目前正在輸入的運算元：最後一個運算子之後的那一段（剛按完運算子時是空字串） */
export function lastOperand(input: string): string {
  for (let i = input.length - 1; i >= 0; i--) {
    if (OPERATORS.has(input[i])) return input.slice(i + 1);
  }
  return input;
}

/** 字串裡有運算子 = 還沒算出結果的算式；表單依此把確認鍵換成「＝」 */
export function hasAmountOperator(input: string): boolean {
  return [...input].some((c) => OPERATORS.has(c));
}

/** 套用一個按鍵，回傳新的輸入字串；不合法的按鍵（例如 TWD 按小數點）原樣回傳 */
export function applyAmountKey(input: string, key: AmountInputKey, currency: CurrencyCode): string {
  if (key === "clear") return "";
  if (key === "backspace") return input.slice(0, -1);

  if (isAmountOperator(key)) {
    // 不支援負數開頭：金額一定是正的，空白時按運算子沒反應
    if (input === "") return input;
    const last = input[input.length - 1];
    // 連按運算子視為改按：「12+」再按 × 變「12*」
    if (OPERATORS.has(last)) return input.slice(0, -1) + key;
    // 「12.」後按運算子，先把沒用的小數點拿掉
    const head = last === "." ? input.slice(0, -1) : input;
    if (head.length + 1 > AMOUNT_EXPRESSION_MAX_LENGTH) return input;
    return head + key;
  }
  if (input.length >= AMOUNT_EXPRESSION_MAX_LENGTH) return input;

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
  const digits = minorDigits(currency);
  // 算式的每個運算元各自處理，運算子原樣保留
  return input.replace(/(\d*)\.(\d*)/g, (_, intPart: string, fracPart: string) =>
    digits === 0 ? intPart : `${intPart}.${fracPart.slice(0, digits)}`,
  );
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

/**
 * 顯示用：整數部分加千分位，保留使用者打到一半的小數，例如 "1234.5" → "1,234.5"；空字串顯示 "0"。
 * 算式的每個運算元各自加千分位，運算子換成 + − × ÷ 並前後留空白，例如 "1200*3" → "1,200 × 3"。
 */
export function displayAmountInput(input: string): string {
  if (input === "") return "0";
  return input
    .split(/([+\-*/])/)
    .map((part) => {
      if (isAmountOperator(part)) return ` ${AMOUNT_OPERATOR_SYMBOLS[part]} `;
      const [intPart, fracPart] = part.split(".");
      const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return fracPart === undefined ? grouped : `${grouped}.${fracPart}`;
    })
    .join("")
    .trimEnd();
}

// ---- T02 計算 ----

export type AmountEvaluationError =
  /** 沒有輸入任何數字 */
  | "empty"
  /** 運算元的小數位數超過幣別（例如 TWD 的 "1.5"），或字串格式不對 */
  | "invalid"
  | "divideByZero"
  /** 結果（捨入後）≤ 0，例如 5−5、3−8、TWD 的 1÷3 */
  | "notPositive"
  /** 結果超過 Number.MAX_SAFE_INTEGER 個最小單位，存不進整數 */
  | "tooLarge";

export type AmountEvaluation =
  { amount: number; error?: undefined } | { amount?: undefined; error: AmountEvaluationError };

/** 有理數 p/q（q > 0），用 BigInt 精確運算，算到最後才捨入一次 */
interface Fraction {
  p: bigint;
  q: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function reduce(p: bigint, q: bigint): Fraction {
  if (q < 0n) [p, q] = [-p, -q];
  const g = gcd(p, q) || 1n;
  return { p: p / g, q: q / g };
}

/**
 * 正分數 p/q 四捨五入到整數：小數部分 ≥ 0.5 進位（round half up）。
 * 例：33.33… → 33、333.33…（10÷3 USD 換成分）→ 333、0.5 → 1、2.5 → 3。
 * 只會用在正數（負數在呼叫前就判定為 notPositive），所以不必處理負數的捨入方向。
 */
export function roundHalfUp(p: bigint, q: bigint): bigint {
  return (2n * p + q) / (2n * q);
}

/**
 * 算出算式的金額（整數最小單位）。規則：
 * - 先乘除後加減，同級由左至右（跟一般計算機、手機內建計算機的手感一致），例如 100+20×3 = 160。
 * - 中間過程用分數精確計算、不捨入，所以 10÷3×3 = 10；只在最後捨入一次到該幣別最小單位
 *   （TWD 整數元、USD 分），四捨五入（roundHalfUp）：100÷3 TWD = 33，10÷3 USD = 3.33。
 * - 結尾多按的運算子或小數點忽略："12+" 視為 12、"12." 視為 12。
 * - 除以 0、捨入後 ≤ 0、超過安全整數都回錯誤，表單據此提示、不存檔。
 * 沒有運算子時等同 amountFromInput。
 */
export function evaluateAmountInput(input: string, currency: CurrencyCode): AmountEvaluation {
  let expr = input;
  while (expr !== "" && (OPERATORS.has(expr[expr.length - 1]) || expr.endsWith("."))) {
    expr = expr.slice(0, -1);
  }
  if (expr === "") return { error: "empty" };

  const tokens = expr.split(/([+\-*/])/);
  const digits = minorDigits(currency);
  const operands: Fraction[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    let token = tokens[i];
    if (token.endsWith(".")) token = token.slice(0, -1);
    if (!/^\d+(\.\d+)?$/.test(token)) return { error: "invalid" };
    const [intPart, fracPart = ""] = token.split(".");
    if (fracPart.length > digits) return { error: "invalid" };
    operands.push(reduce(BigInt(intPart + fracPart), 10n ** BigInt(fracPart.length)));
  }

  // 第一輪：乘除合併成一項；第二輪：各項加減
  const terms: { sign: 1n | -1n; value: Fraction }[] = [{ sign: 1n, value: operands[0] }];
  for (let i = 1; i < operands.length; i++) {
    const op = tokens[i * 2 - 1];
    const right = operands[i];
    if (op === "+" || op === "-") {
      terms.push({ sign: op === "+" ? 1n : -1n, value: right });
      continue;
    }
    const last = terms[terms.length - 1];
    if (op === "*") {
      last.value = reduce(last.value.p * right.p, last.value.q * right.q);
    } else {
      if (right.p === 0n) return { error: "divideByZero" };
      last.value = reduce(last.value.p * right.q, last.value.q * right.p);
    }
  }
  let sum: Fraction = { p: 0n, q: 1n };
  for (const { sign, value } of terms) {
    sum = reduce(sum.p * value.q + sign * value.p * sum.q, sum.q * value.q);
  }

  if (sum.p <= 0n) return { error: "notPositive" };
  const minor = roundHalfUp(sum.p * 10n ** BigInt(digits), sum.q);
  if (minor <= 0n) return { error: "notPositive" };
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return { error: "tooLarge" };
  return { amount: Number(minor) };
}

/** 計算錯誤 → 給使用者看的訊息 */
export function amountEvaluationMessage(
  error: AmountEvaluationError,
  currency: CurrencyCode,
): string {
  switch (error) {
    case "empty":
      return "請輸入金額";
    case "invalid": {
      const digits = minorDigits(currency);
      return digits === 0 ? `${currency} 只能輸入整數` : `${currency} 最多 ${digits} 位小數`;
    }
    case "divideByZero":
      return "不能除以 0";
    case "notPositive":
      return "金額必須大於 0";
    case "tooLarge":
      return "金額太大，超過可記錄的上限";
  }
}
