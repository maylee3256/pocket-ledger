/**
 * T16 主幣別帳戶的外幣消費（例如台幣信用卡刷日幣）：表單草稿 ↔ 交易欄位的純函式。
 *
 * 規則：
 * - 只用在主幣別帳戶的收支。外幣帳戶本身就是外幣（T13 的 rate／baseAmount），轉帳不計入收支，都不存這些欄位。
 * - 使用者輸入三樣：原始消費金額（原始幣別）、主幣別消費金額（照帳單或自己估的，對帳時再改）、
 *   選填的海外手續費（主幣別或原始幣別）。不自動抓匯率、不估計，匯率只由金額反推給畫面看。
 * - 交易的 amount ＝ 主幣別消費 ＋ foreignFee，所以餘額、報表、預算、信用卡帳單全部照舊讀 amount。
 * - 手續費用原始幣別輸入時，依消費的隱含匯率換成主幣別（currency.ts 的 scaleByAmounts），
 *   換算結果存 foreignFee、原始值存 originalFee；之後改主幣別消費金額，存檔時會重新換算。
 */
import type { Account, CurrencyCode, Transaction } from "../interface/ledger";
import { amountEvaluationMessage, amountToInput, evaluateAmountInput } from "./amountInput";
import { scaleByAmounts } from "./currency";

/** 手續費用哪個幣別輸入：主幣別，或跟消費相同的原始幣別 */
export type ForeignFeeCurrency = "primary" | "original";

/** 表單草稿裡的外幣消費；金額都是鍵盤輸入的字串（可以是算式） */
export interface ForeignSpendDraft {
  currency: CurrencyCode;
  /** 原始消費金額，原始幣別 */
  amountInput: string;
  /** 海外手續費；空白或 0 代表沒有 */
  feeInput: string;
  feeCurrency: ForeignFeeCurrency;
}

export type ForeignSpendFields = Pick<
  Transaction,
  "originalCurrency" | "originalAmount" | "foreignFee" | "originalFee"
>;

export const FOREIGN_SPEND_KEYS = [
  "originalCurrency",
  "originalAmount",
  "foreignFee",
  "originalFee",
] as const satisfies readonly (keyof ForeignSpendFields)[];

/** 常用的外幣，排在「最近用過」與「帳戶幣別」之後 */
export const COMMON_FOREIGN_CURRENCIES: readonly CurrencyCode[] = [
  "JPY",
  "USD",
  "EUR",
  "KRW",
  "HKD",
  "CNY",
  "THB",
  "SGD",
  "GBP",
  "AUD",
];

export function isForeignSpend(tx: Partial<ForeignSpendFields>): boolean {
  return !!tx.originalCurrency && tx.originalAmount !== undefined;
}

/** 拿掉外幣消費的欄位（改帳戶、改類型、清掉外幣時用） */
export function clearForeignSpend(tx: Partial<ForeignSpendFields>): void {
  for (const key of FOREIGN_SPEND_KEYS) delete tx[key];
}

export function newForeignSpendDraft(currency: CurrencyCode): ForeignSpendDraft {
  return { currency, amountInput: "", feeInput: "", feeCurrency: "primary" };
}

/**
 * 交易或初始值 → 草稿。amountInput 是主幣別消費（amount − foreignFee，不含手續費）；
 * 不是外幣消費時 foreign 是 undefined、amountInput 就是 amount。
 */
export function foreignSpendDraftOf(
  source: { amount?: number } & Partial<ForeignSpendFields>,
  primaryCurrency: CurrencyCode,
): { amountInput: string; foreign?: ForeignSpendDraft } {
  if (!isForeignSpend(source)) {
    return {
      amountInput: source.amount !== undefined ? amountToInput(source.amount, primaryCurrency) : "",
    };
  }
  const currency = source.originalCurrency!;
  const fee = source.foreignFee ?? 0;
  const consumption = source.amount !== undefined ? source.amount - fee : undefined;
  const feeCurrency: ForeignFeeCurrency = source.originalFee !== undefined ? "original" : "primary";
  return {
    amountInput:
      consumption !== undefined && consumption > 0
        ? amountToInput(consumption, primaryCurrency)
        : "",
    foreign: {
      currency,
      amountInput: amountToInput(source.originalAmount!, currency),
      feeInput:
        feeCurrency === "original"
          ? amountToInput(source.originalFee!, currency)
          : fee > 0
            ? amountToInput(fee, primaryCurrency)
            : "",
      feeCurrency,
    },
  };
}

/** 手續費欄有沒有填（空白或只輸入 0 視為沒有） */
export function hasForeignFeeInput(feeInput: string): boolean {
  return feeInput !== "" && !/^0*\.?0*$/.test(feeInput);
}

export type ForeignSpendErrors = { originalAmount?: string; foreignFee?: string };

export type ForeignSpendEvaluation =
  | {
      fields: ForeignSpendFields & { originalCurrency: CurrencyCode; originalAmount: number };
      fee: number;
      errors?: undefined;
    }
  | { fields?: undefined; fee?: undefined; errors: ForeignSpendErrors };

/**
 * 草稿 → 交易欄位。consumption 是已驗證的主幣別消費金額；它不合法（null）時只檢查原始金額與手續費，
 * 不回傳欄位（呼叫端本來就會因為金額錯誤而不存檔）。fee 是要加進 amount 的主幣別手續費。
 */
export function evaluateForeignSpend(
  foreign: ForeignSpendDraft,
  consumption: number | null,
  primaryCurrency: CurrencyCode,
): ForeignSpendEvaluation {
  const errors: ForeignSpendErrors = {};
  const { currency } = foreign;

  let originalAmount: number | null = null;
  const amountResult = evaluateAmountInput(foreign.amountInput, currency);
  if (amountResult.error) {
    errors.originalAmount = /^0*\.?0*$/.test(foreign.amountInput)
      ? `請輸入${currency}金額`
      : `${currency}金額：${amountEvaluationMessage(amountResult.error, currency)}`;
  } else {
    originalAmount = amountResult.amount;
  }

  let feeAmount: number | null = null;
  const hasFee = hasForeignFeeInput(foreign.feeInput);
  const feeCurrency = foreign.feeCurrency === "original" ? currency : primaryCurrency;
  if (hasFee) {
    const feeResult = evaluateAmountInput(foreign.feeInput, feeCurrency);
    if (feeResult.error) {
      errors.foreignFee = `手續費：${amountEvaluationMessage(feeResult.error, feeCurrency)}`;
    } else {
      feeAmount = feeResult.amount;
    }
  }

  if (Object.keys(errors).length > 0 || originalAmount === null || consumption === null) {
    return { errors };
  }

  const fields: ForeignSpendFields & { originalCurrency: CurrencyCode; originalAmount: number } = {
    originalCurrency: currency,
    originalAmount,
  };
  let fee = 0;
  if (feeAmount !== null) {
    if (foreign.feeCurrency === "original") {
      fee = scaleByAmounts(feeAmount, originalAmount, consumption)!;
      fields.originalFee = feeAmount;
    } else {
      fee = feeAmount;
    }
    // 外幣手續費小到換算成 0 時仍記下原始值；主幣別手續費一定 > 0
    fields.foreignFee = fee;
  }
  return { fields, fee };
}

/**
 * 表單選幣別用的清單（不含主幣別），依序：recent（例如正在修改那筆的幣別、上一次記的幣別）、
 * 各帳戶的外幣、常用外幣，去除重複。
 */
export function foreignCurrencyOptions(
  recent: readonly (CurrencyCode | undefined)[],
  accounts: readonly Pick<Account, "currency">[],
  primaryCurrency: CurrencyCode,
): CurrencyCode[] {
  const seen = new Set<CurrencyCode>([primaryCurrency]);
  const result: CurrencyCode[] = [];
  const add = (currency: CurrencyCode | undefined) => {
    if (!currency || seen.has(currency)) return;
    seen.add(currency);
    result.push(currency);
  };
  for (const currency of recent) add(currency);
  for (const account of accounts) add(account.currency);
  for (const currency of COMMON_FOREIGN_CURRENCIES) add(currency);
  return result;
}
