import { normalizeRateInput } from "./currency";
import type {
  Account,
  Budget,
  ID,
  LedgerBackup,
  RecurringRule,
  Tag,
  Transaction,
} from "../interface/ledger";

/**
 * 寫入資料庫前的金額檢查。金額一律存整數最小單位（見 money.ts），
 * 在資料來源入口擋下浮點數，錯誤才不會默默累積進帳目。
 */

export class LedgerIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerIntegrityError";
  }
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new LedgerIntegrityError(`${label} 必須是整數最小單位，收到 ${value}`);
  }
}

/** 24 小時制 HH:mm；排序直接比字串，所以一定要補零（"9:05" 不合法） */
export function isValidTimeOfDay(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function assertValidRate(rate: string | undefined, label: string): void {
  if (rate !== undefined && (typeof rate !== "string" || normalizeRateInput(rate) === null)) {
    throw new LedgerIntegrityError(`${label} 必須是大於 0 的十進位數字字串，收到 ${String(rate)}`);
  }
}

/**
 * 交易金額：正整數，方向由 type 決定；有 time（T05）時必須是 HH:mm，同日排序才會正確。
 * T13：baseAmount 是主幣別整數（極小的外幣金額可能換算成 0，所以允許 0）；toAmount 是正整數；rate 是匯率字串。
 */
/** T06：tagIds 是不重複的非空字串陣列；空陣列也不收（沒有標籤就不存這欄，查詢與比對才一致） */
function assertValidTagIds(tagIds: unknown, label: string): void {
  if (tagIds === undefined) return;
  if (
    !Array.isArray(tagIds) ||
    tagIds.length === 0 ||
    tagIds.some((id) => typeof id !== "string" || id === "") ||
    new Set(tagIds).size !== tagIds.length
  ) {
    throw new LedgerIntegrityError(
      `${label} 的標籤必須是不重複的 id 陣列，收到 ${JSON.stringify(tagIds)}`,
    );
  }
}

export function assertValidTransaction(
  tx: Pick<Transaction, "id" | "amount" | "time"> &
    Partial<
      Pick<
        Transaction,
        | "rate"
        | "baseAmount"
        | "toAmount"
        | "originalCurrency"
        | "originalAmount"
        | "foreignFee"
        | "originalFee"
      >
    > & { tagIds?: ID[] },
): void {
  assertSafeInteger(tx.amount, `交易 ${tx.id} 的金額`);
  if (tx.amount <= 0) throw new LedgerIntegrityError(`交易 ${tx.id} 的金額必須大於 0`);
  if (tx.time !== undefined && !isValidTimeOfDay(tx.time)) {
    throw new LedgerIntegrityError(`交易 ${tx.id} 的時間必須是 HH:mm，收到 ${tx.time}`);
  }
  if (tx.baseAmount !== undefined) {
    assertSafeInteger(tx.baseAmount, `交易 ${tx.id} 的主幣別金額`);
    if (tx.baseAmount < 0) throw new LedgerIntegrityError(`交易 ${tx.id} 的主幣別金額不可為負`);
  }
  if (tx.toAmount !== undefined) {
    assertSafeInteger(tx.toAmount, `交易 ${tx.id} 的轉入金額`);
    if (tx.toAmount <= 0) throw new LedgerIntegrityError(`交易 ${tx.id} 的轉入金額必須大於 0`);
  }
  assertValidRate(tx.rate, `交易 ${tx.id} 的匯率`);
  assertValidTagIds(tx.tagIds, `交易 ${tx.id}`);
  assertValidForeignSpend(tx);
}

/**
 * T16 外幣消費：原始幣別與原始金額（正整數）一起出現；手續費（主幣別，≥ 0）已含在 amount 裡，所以小於 amount；
 * 原始幣別的手續費（originalFee，正整數）一定伴隨換算後的 foreignFee。
 */
function assertValidForeignSpend(
  tx: Pick<Transaction, "id" | "amount"> &
    Partial<
      Pick<Transaction, "originalCurrency" | "originalAmount" | "foreignFee" | "originalFee">
    >,
): void {
  const label = `交易 ${tx.id}`;
  const hasCurrency = tx.originalCurrency !== undefined;
  const hasAmount = tx.originalAmount !== undefined;
  if (hasCurrency !== hasAmount) {
    throw new LedgerIntegrityError(`${label} 的原始幣別與原始金額必須同時存在`);
  }
  if (hasCurrency && (typeof tx.originalCurrency !== "string" || tx.originalCurrency === "")) {
    throw new LedgerIntegrityError(
      `${label} 的原始幣別必須是幣別代碼，收到 ${String(tx.originalCurrency)}`,
    );
  }
  if (hasAmount) {
    assertSafeInteger(tx.originalAmount!, `${label} 的原始金額`);
    if (tx.originalAmount! <= 0) throw new LedgerIntegrityError(`${label} 的原始金額必須大於 0`);
  }
  if (tx.foreignFee !== undefined) {
    if (!hasAmount) throw new LedgerIntegrityError(`${label} 有海外手續費但沒有原始金額`);
    assertSafeInteger(tx.foreignFee, `${label} 的海外手續費`);
    if (tx.foreignFee < 0 || tx.foreignFee >= tx.amount) {
      throw new LedgerIntegrityError(`${label} 的海外手續費必須 ≥ 0 且小於交易金額`);
    }
  }
  if (tx.originalFee !== undefined) {
    if (tx.foreignFee === undefined) {
      throw new LedgerIntegrityError(`${label} 的原始幣別手續費必須同時有換算後的海外手續費`);
    }
    assertSafeInteger(tx.originalFee, `${label} 的原始幣別手續費`);
    if (tx.originalFee <= 0) throw new LedgerIntegrityError(`${label} 的原始幣別手續費必須大於 0`);
  }
}

/** YYYY-MM-DD 且是存在的日期；這裡不用 dayjs，避免資料入口跟 transactions.ts 互相 import */
function isRealISODate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * 初始餘額可為負（例如信用卡帶著欠款開始記）。
 * R08 估值匯率紀錄：每筆日期合法、匯率合法、同一天只有一筆（換算規則靠「某天的最近一筆」才唯一）。
 */
export function assertValidAccount(account: Account): void {
  assertSafeInteger(account.initialBalance, `帳戶 ${account.id} 的初始餘額`);
  assertValidRate(account.exchangeRate, `帳戶 ${account.id} 的估值匯率`);
  assertValidAutopay(account);
  if (account.exchangeRates === undefined) return;
  if (!Array.isArray(account.exchangeRates)) {
    throw new LedgerIntegrityError(`帳戶 ${account.id} 的估值匯率紀錄必須是陣列`);
  }
  const dates = new Set<string>();
  for (const record of account.exchangeRates) {
    const label = `帳戶 ${account.id} 的估值匯率紀錄`;
    if (typeof record !== "object" || record === null || !isRealISODate(record.date)) {
      throw new LedgerIntegrityError(`${label}日期必須是 YYYY-MM-DD，收到 ${String(record?.date)}`);
    }
    if (dates.has(record.date)) {
      throw new LedgerIntegrityError(`${label}同一天只能有一筆，重複 ${record.date}`);
    }
    dates.add(record.date);
    assertValidRate(record.rate ?? "", `${label}（${record.date}）`);
  }
}

function assertValidAutopay(account: Account): void {
  const autopay = account.autopay;
  if (autopay === undefined) return;
  const label = `帳戶 ${account.id} 的自動扣繳`;
  if (typeof autopay !== "object" || autopay === null) {
    throw new LedgerIntegrityError(`${label}格式不正確`);
  }
  if (typeof autopay.fromAccountId !== "string" || autopay.fromAccountId === "") {
    throw new LedgerIntegrityError(`${label}缺少扣款帳戶`);
  }
  if (!isRealISODate(autopay.since)) {
    throw new LedgerIntegrityError(
      `${label}開始日期必須是 YYYY-MM-DD，收到 ${String(autopay.since)}`,
    );
  }
  if (autopay.lastMonth !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(autopay.lastMonth)) {
    throw new LedgerIntegrityError(
      `${label}的帳單月份必須是 YYYY-MM，收到 ${String(autopay.lastMonth)}`,
    );
  }
}

function assertValidBudget(budget: Budget): void {
  if (!Array.isArray(budget.categoryLimits)) {
    throw new LedgerIntegrityError(`預算方案 ${budget.id} 缺少分類金額`);
  }
  for (const l of budget.categoryLimits) {
    assertSafeInteger(l.limit, `預算方案 ${budget.id} 的分類 ${l.categoryId} 金額`);
  }
}

function assertValidRecurring(rule: RecurringRule): void {
  assertValidTransaction({
    id: `週期 ${rule.id}`,
    amount: rule.template.amount,
    tagIds: rule.template.tagIds,
  });
}

/** T06：標籤名稱不可空白；重複名稱由呼叫端用 tags.ts 的 validateTagName 檢查 */
export function assertValidTag(tag: Tag): void {
  if (typeof tag.name !== "string" || tag.name.trim() === "") {
    throw new LedgerIntegrityError(`標籤 ${tag.id} 的名稱不可空白`);
  }
}

/** 還原前整份檢查，任何一筆有問題就整份拒絕，避免還原到一半 */
export function assertValidBackup(backup: LedgerBackup): void {
  backup.accounts.forEach(assertValidAccount);
  backup.transactions.forEach(assertValidTransaction);
  backup.budgets.forEach(assertValidBudget);
  backup.recurring.forEach(assertValidRecurring);
  backup.tags.forEach(assertValidTag);
}
