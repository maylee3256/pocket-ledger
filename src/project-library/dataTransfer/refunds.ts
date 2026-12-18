/**
 * T12 退款的規則：哪些交易可以記退款、還能退多少、草稿 → 退款交易、原支出改分類／專案時同步退款。
 *
 * 資料形式（見 interface/ledger.ts 的 Transaction.refundOfId）：
 * - 退款是 type "income" 的交易，refundOfId 指向原支出。帳戶餘額照收入增加，balance.ts 等不必改。
 * - 報表與預算把退款當「負的支出」（currency.ts 的 incomeExpenseEffect）：從原支出的分類與專案扣掉，
 *   日期用退款當天。所以 11 月買、12 月退，11 月的支出不變、12 月的支出少一筆（可能是負的）；
 *   取捨：歷史月份的數字不會因為之後的退款而改變，跟信用卡帳單、銀行明細的看法一致。
 * - categoryId、projectId、tagIds 存原支出的值，報表用日期區間、專案索引或標籤篩選查到退款時
 *   不必回頭找原交易（R06 標籤排行因此也扣得到退款）；原支出改了分類、專案或標籤，
 *   saveTransactions 會一併改它的退款（refundSourcesToSync + syncRefunds）。
 *
 * 限制：
 * - 只能對支出記退款（收入、轉帳、退款本身都不行）。
 * - 退款帳戶的幣別必須跟原支出的帳戶相同（不做跨幣別退款）；預設退回原帳戶。
 * - 同一筆支出的退款累計不能超過原金額。
 * - 退款日期不能早於原支出。
 * - 外幣：沿用原支出的匯率換算 baseAmount；累計退滿時用「原 baseAmount − 其他退款」補尾差，
 *   全額退款後淨額剛好是 0，不會因為分次捨入留下 1 元。原支出缺匯率時退款也缺（報表一樣標示）。
 */
import type {
  Account,
  CurrencyCode,
  ID,
  ISODate,
  TimeOfDay,
  Transaction,
} from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { amountEvaluationMessage, amountToInput, evaluateAmountInput } from "./amountInput";
import { convertAmount } from "./currency";
import { isValidTimeOfDay } from "./ledgerIntegrity";
import {
  DEFAULT_PRIMARY_CURRENCY,
  isValidISODate,
  todayISO,
  TRANSACTION_NOTE_MAX_LENGTH,
} from "./transactions";

/** 這筆交易可以記退款嗎：只有支出可以 */
export function canRecordRefund(tx: Pick<Transaction, "type">): boolean {
  return tx.type === "expense";
}

/** 某筆支出的全部退款，依日期、建立時間排序 */
export function refundsOf(originalId: ID, transactions: readonly Transaction[]): Transaction[] {
  return transactions
    .filter((t) => t.refundOfId === originalId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt));
}

/** 已退金額（原支出帳戶幣別的整數最小單位）；excludeId 是修改中的那筆退款，不算進去 */
export function refundedAmount(
  originalId: ID,
  transactions: readonly Transaction[],
  excludeId?: ID,
): number {
  return refundsOf(originalId, transactions)
    .filter((t) => t.id !== excludeId)
    .reduce((sum, t) => sum + t.amount, 0);
}

/** 還能退多少；原支出被改小到比已退還少時回 0 */
export function refundableAmount(
  original: Pick<Transaction, "id" | "amount">,
  transactions: readonly Transaction[],
  excludeId?: ID,
): number {
  return Math.max(0, original.amount - refundedAmount(original.id, transactions, excludeId));
}

/** 退款可選的帳戶：可記帳的帳戶中，幣別跟原支出帳戶相同的；keepId（修改時原本的帳戶）封存了也列出 */
export function refundAccountOptions(
  accounts: readonly Account[],
  currency: CurrencyCode | undefined,
  keepId?: ID,
): Account[] {
  return selectableAccounts(accounts, keepId).filter((a) => a.currency === currency);
}

export interface RefundDraft {
  /** 鍵盤輸入的金額字串（可以是算式，規則同記帳表單） */
  amountInput: string;
  accountId: ID | "";
  date: ISODate;
  /** HH:mm；空字串代表不記時間 */
  time: TimeOfDay | "";
  note: string;
}

export type RefundDraftErrors = Partial<
  Record<"original" | "amount" | "accountId" | "date" | "time" | "note", string>
>;

/** 新增退款的草稿：預設全額退回原帳戶、日期今天（原支出在未來時用原支出的日期） */
export function newRefundDraft(
  original: Transaction,
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  options: { today?: ISODate } = {},
): RefundDraft {
  const currency = accounts.find((a) => a.id === original.accountId)?.currency;
  const remaining = refundableAmount(original, transactions);
  const today = options.today ?? todayISO();
  return {
    amountInput: currency && remaining > 0 ? amountToInput(remaining, currency) : "",
    accountId: original.accountId,
    date: today < original.date ? original.date : today,
    time: "",
    note: "",
  };
}

/** 既有退款 → 草稿（修改用） */
export function draftFromRefund(refund: Transaction, accounts: readonly Account[]): RefundDraft {
  const currency = accounts.find((a) => a.id === refund.accountId)?.currency;
  return {
    amountInput: currency ? amountToInput(refund.amount, currency) : String(refund.amount),
    accountId: refund.accountId,
    date: refund.date,
    time: refund.time ?? "",
    note: refund.note ?? "",
  };
}

export interface RefundFromDraftContext {
  original: Transaction;
  accounts: readonly Account[];
  /** 資料庫目前的交易（至少要含原支出的全部退款），用來算還能退多少 */
  transactions: readonly Transaction[];
  /** 新增時給 id 與 createdAt；修改時給原本的退款 */
  base: Pick<Transaction, "id" | "createdAt"> & Partial<Transaction>;
  now?: number;
  primaryCurrency?: CurrencyCode;
}

export type RefundFromDraftResult =
  | { transaction: Transaction; errors?: undefined }
  | { transaction?: undefined; errors: RefundDraftErrors };

/** 草稿 → 退款交易；規則見檔頭 */
export function refundFromDraft(
  draft: RefundDraft,
  ctx: RefundFromDraftContext,
): RefundFromDraftResult {
  const { original, base } = ctx;
  const errors: RefundDraftErrors = {};
  if (!canRecordRefund(original)) errors.original = "只能對支出記退款";

  const originalAccount = ctx.accounts.find((a) => a.id === original.accountId);
  const currency = originalAccount?.currency;
  const account = refundAccountOptions(ctx.accounts, currency, base.accountId).find(
    (a) => a.id === draft.accountId,
  );
  if (!originalAccount) errors.accountId = "原支出的帳戶已不存在";
  else if (!account) errors.accountId = `請選擇 ${currency} 帳戶`;

  const remaining = refundableAmount(original, ctx.transactions, base.id);
  let amount: number | null = null;
  if (currency) {
    const result = evaluateAmountInput(draft.amountInput, currency);
    if (result.error) {
      errors.amount = /^0*\.?0*$/.test(draft.amountInput)
        ? "請輸入金額"
        : amountEvaluationMessage(result.error, currency);
    } else if (result.amount > remaining) {
      errors.amount = remaining === 0 ? "這筆支出已全額退款" : "退款累計不能超過原支出金額";
    } else {
      amount = result.amount;
    }
  }

  if (!isValidISODate(draft.date)) errors.date = "請選擇日期";
  else if (draft.date < original.date) errors.date = "退款日期不能早於原支出";
  if (draft.time !== "" && !isValidTimeOfDay(draft.time)) errors.time = "時間格式不正確";
  const note = draft.note.trim();
  if (note.length > TRANSACTION_NOTE_MAX_LENGTH) {
    errors.note = `備註最多 ${TRANSACTION_NOTE_MAX_LENGTH} 個字`;
  }

  if (Object.keys(errors).length > 0 || !account || amount === null) return { errors };

  const transaction: Transaction = {
    ...base,
    type: "income",
    amount,
    accountId: account.id,
    date: draft.date,
    refundOfId: original.id,
    createdAt: base.createdAt,
    updatedAt: ctx.now ?? Date.now(),
  };
  for (const key of [
    "toAccountId",
    "toAmount",
    "categoryId",
    "projectId",
    "time",
    "note",
    "rate",
    "baseAmount",
    "feeForTransferId",
    "settlementForTransferId",
    "debtClearingId",
    "installment",
    "tagIds",
  ] as const) {
    delete transaction[key];
  }
  if (original.categoryId) transaction.categoryId = original.categoryId;
  if (original.projectId) transaction.projectId = original.projectId;
  if (original.tagIds?.length) transaction.tagIds = [...original.tagIds];
  if (draft.time) transaction.time = draft.time;
  if (note) transaction.note = note;

  const primary = ctx.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  if (account.currency !== primary && original.rate && original.baseAmount !== undefined) {
    transaction.rate = original.rate;
    const others = refundsOf(original.id, ctx.transactions).filter((t) => t.id !== base.id);
    const othersAmount = others.reduce((s, t) => s + t.amount, 0);
    transaction.baseAmount =
      othersAmount + amount === original.amount
        ? Math.max(0, original.baseAmount - others.reduce((s, t) => s + (t.baseAmount ?? 0), 0))
        : convertAmount(amount, account.currency, original.rate, primary)!;
  }
  return { transaction };
}

/**
 * 寫入前判斷：這次要存的支出裡，哪些改了分類、專案或標籤（跟資料庫原本的版本比）。
 * 沒有原版本（新增、復原刪掉的交易）的不算。
 * 回傳空的 Map 時不必再去找退款，一般存檔不會多一次全表掃描。
 */
export function refundSourcesToSync(
  saving: readonly Transaction[],
  previousById: ReadonlyMap<ID, Transaction>,
): Map<ID, Transaction> {
  const changed = new Map<ID, Transaction>();
  for (const tx of saving) {
    if (tx.type !== "expense") continue;
    const prev = previousById.get(tx.id);
    if (!prev) continue;
    if (!sameRefundScope(prev, tx)) changed.set(tx.id, tx);
  }
  return changed;
}

/**
 * 把退款的分類、專案、標籤改成跟原支出一致。candidates 是可能的退款（呼叫端可以給全部交易）；
 * skipIds 是這次寫入本來就要存的交易（呼叫端明確給的版本優先，不覆蓋）。只回傳真的有變的退款。
 */
export function syncRefunds(
  originals: ReadonlyMap<ID, Transaction>,
  candidates: readonly Transaction[],
  options: { skipIds?: ReadonlySet<ID>; now?: number } = {},
): Transaction[] {
  const updated: Transaction[] = [];
  for (const refund of candidates) {
    if (!refund.refundOfId || options.skipIds?.has(refund.id)) continue;
    const original = originals.get(refund.refundOfId);
    if (!original) continue;
    if (sameRefundScope(refund, original)) continue;
    const next: Transaction = { ...refund, updatedAt: options.now ?? Date.now() };
    delete next.categoryId;
    delete next.projectId;
    delete next.tagIds;
    if (original.categoryId) next.categoryId = original.categoryId;
    if (original.projectId) next.projectId = original.projectId;
    if (original.tagIds?.length) next.tagIds = [...original.tagIds];
    updated.push(next);
  }
  return updated;
}

/** 分類、專案、標籤（不計順序與重複）都相同；退款要跟原支出一致的就是這三項 */
function sameRefundScope(
  a: Pick<Transaction, "categoryId" | "projectId" | "tagIds">,
  b: Pick<Transaction, "categoryId" | "projectId" | "tagIds">,
): boolean {
  const tags = (t: Pick<Transaction, "tagIds">) => [...new Set(t.tagIds ?? [])].sort().join("|");
  return a.categoryId === b.categoryId && a.projectId === b.projectId && tags(a) === tags(b);
}
