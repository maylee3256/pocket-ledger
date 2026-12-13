/**
 * T09 記帳範本與「用初始值開新表單」（TransactionFormProvider 的 openNew）共用的純函式。
 *
 * 初始值（TransactionPrefill）→ 表單草稿的規則：
 * - 日期一律今天、時間一律現在（範本不含日期；T10 複製一筆也是記成今天的新交易）。
 * - 帳戶：初始值的帳戶可選（未封存、不是往來對象等）就用它，否則用上一次的帳戶或第一個（同新增）。
 *   轉帳的轉入帳戶同理，跟轉出相同時換成另一個可選帳戶。
 * - 分類：存在、kind 跟類型相符、沒封存才帶入，否則留空讓使用者選（存檔時會要求）。
 * - 專案、標籤：已封存的專案、已刪除的標籤略過（sanitizePrefill，由呼叫端給專案與標籤清單）。
 * - 匯率不在初始值裡：外幣帳戶一律帶「同幣別上一次的匯率」（rateFor），跟新增一樣。
 * - 金額依帳戶幣別換回鍵盤字串；轉入金額只有跨幣別轉帳才帶。
 * - 轉帳手續費（T03）帶回手續費金額與分類，存檔時照樣另記一筆支出。
 */
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  Project,
  Tag,
  Transaction,
  TransactionPrefill,
  TransactionTemplate,
} from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { amountToInput, evaluateAmountInput } from "./amountInput";
import { isCategoryArchived } from "./categories";
import { normalizeTagIds } from "./tags";
import { compareBySortOrder } from "./transactionQuery";
import {
  categoryKindOf,
  DEFAULT_PRIMARY_CURRENCY,
  hasFeeInput,
  newTransactionDraft,
  type TransactionDraft,
} from "./transactions";

export interface DraftFromPrefillOptions {
  /** 測試可固定；日期、時間由它推算 */
  now?: Date;
  /** 初始值沒有帳戶或帳戶不能用時優先選的帳戶（上一次用的） */
  preferredAccountId?: ID;
  rateFor?: (currency: CurrencyCode) => string;
  primaryCurrency?: CurrencyCode;
}

/** 初始值 → 新增用的草稿（日期今天、時間現在） */
export function draftFromPrefill(
  prefill: TransactionPrefill,
  accounts: readonly Account[],
  categories: readonly Category[],
  options: DraftFromPrefillOptions = {},
): TransactionDraft {
  const selectable = selectableAccounts(accounts);
  const usable = (id: ID | undefined) => !!id && selectable.some((a) => a.id === id);
  const draft = newTransactionDraft(accounts, {
    type: prefill.type,
    now: options.now,
    preferredAccountId: usable(prefill.accountId) ? prefill.accountId : options.preferredAccountId,
    rateFor: options.rateFor,
    primaryCurrency: options.primaryCurrency,
  });
  const account = accounts.find((a) => a.id === draft.accountId);
  const toInput = (amount: number | undefined, currency: CurrencyCode | undefined) =>
    amount !== undefined && currency ? amountToInput(amount, currency) : "";

  draft.amountInput = toInput(prefill.amount, account?.currency);
  if (prefill.type === "transfer") {
    if (usable(prefill.toAccountId) && prefill.toAccountId !== draft.accountId) {
      draft.toAccountId = prefill.toAccountId!;
    }
    const toAccount = accounts.find((a) => a.id === draft.toAccountId);
    if (toAccount && account && toAccount.currency !== account.currency) {
      draft.toAmountInput = toInput(prefill.toAmount, toAccount.currency);
    }
    if (prefill.fee) {
      draft.feeInput = toInput(prefill.fee.amount, account?.currency);
      if (usableCategory(prefill.fee.categoryId, "expense", categories)) {
        draft.feeCategoryId = prefill.fee.categoryId!;
      }
    }
  }
  const kind = categoryKindOf(prefill.type);
  if (kind && usableCategory(prefill.categoryId, kind, categories)) {
    draft.categoryId = prefill.categoryId!;
  }
  draft.projectId = prefill.projectId ?? "";
  draft.tagIds = [...(prefill.tagIds ?? [])];
  draft.note = prefill.note ?? "";
  return draft;
}

function usableCategory(
  id: ID | undefined,
  kind: "expense" | "income",
  categories: readonly Category[],
): boolean {
  const category = id ? categories.find((c) => c.id === id) : undefined;
  return !!category && category.kind === kind && !isCategoryArchived(category, categories);
}

/**
 * 拿掉已封存或不存在的專案、已刪除的標籤。表單的專案選單不列封存的專案，
 * 不先拿掉的話畫面上看不到、存檔時卻會默默帶上。不改動輸入。
 */
export function sanitizePrefill(
  prefill: TransactionPrefill,
  refs: { projects: readonly Project[]; tags: readonly Tag[] },
): TransactionPrefill {
  const next: TransactionPrefill = { ...prefill };
  if (next.projectId && !refs.projects.some((p) => p.id === next.projectId && !p.archived)) {
    delete next.projectId;
  }
  const tagIds = normalizeTagIds(
    prefill.tagIds?.filter((id) => refs.tags.some((t) => t.id === id)),
  );
  if (tagIds) next.tagIds = tagIds;
  else delete next.tagIds;
  return next;
}

/**
 * 既有交易 → 初始值（T10 複製一筆用）：日期、時間、匯率、id 都不帶；
 * 轉帳有手續費時把手續費支出（findTransferFee）一起傳進來。
 */
export function prefillFromTransaction(tx: Transaction, fee?: Transaction): TransactionPrefill {
  const prefill: TransactionPrefill = { type: tx.type, amount: tx.amount, accountId: tx.accountId };
  if (tx.type === "transfer") {
    if (tx.toAccountId) prefill.toAccountId = tx.toAccountId;
    if (tx.toAmount !== undefined) prefill.toAmount = tx.toAmount;
    if (fee) prefill.fee = { amount: fee.amount, categoryId: fee.categoryId };
  } else if (tx.categoryId) {
    prefill.categoryId = tx.categoryId;
  }
  if (tx.projectId) prefill.projectId = tx.projectId;
  if (tx.tagIds?.length) prefill.tagIds = [...tx.tagIds];
  if (tx.note) prefill.note = tx.note;
  return prefill;
}

/**
 * 表單目前的內容 → 初始值（「存成範本」）。跟存交易不同，欄位可以不完整：
 * 金額空白就不存（帶入後再輸入），只有金額或手續費寫錯（例如算式除以 0）才回錯誤。
 */
export function prefillFromDraft(
  draft: TransactionDraft,
  accounts: readonly Account[],
): { prefill: TransactionPrefill; error?: undefined } | { error: string } {
  const account = accounts.find((a) => a.id === draft.accountId);
  const currency = account?.currency ?? DEFAULT_PRIMARY_CURRENCY;
  const amountOf = (input: string, label: string, cur: CurrencyCode) => {
    if (!hasFeeInput(input)) return { amount: undefined };
    const result = evaluateAmountInput(input, cur);
    return result.error ? { error: `${label}無法計算，請修正或清空` } : { amount: result.amount };
  };
  const prefill: TransactionPrefill = { type: draft.type };
  const amount = amountOf(draft.amountInput, "金額", currency);
  if (amount.error) return { error: amount.error };
  if (amount.amount) prefill.amount = amount.amount;
  if (account) prefill.accountId = account.id;
  if (draft.type === "transfer") {
    const toAccount = accounts.find((a) => a.id === draft.toAccountId);
    if (toAccount) prefill.toAccountId = toAccount.id;
    if (toAccount && toAccount.currency !== currency) {
      const toAmount = amountOf(draft.toAmountInput, "轉入金額", toAccount.currency);
      if (toAmount.error) return { error: toAmount.error };
      if (toAmount.amount) prefill.toAmount = toAmount.amount;
    }
    const fee = amountOf(draft.feeInput, "手續費", currency);
    if (fee.error) return { error: fee.error };
    if (fee.amount) {
      prefill.fee = { amount: fee.amount };
      if (draft.feeCategoryId) prefill.fee.categoryId = draft.feeCategoryId;
    }
  } else if (draft.categoryId) {
    prefill.categoryId = draft.categoryId;
  }
  if (draft.projectId) prefill.projectId = draft.projectId;
  const tagIds = normalizeTagIds(draft.tagIds);
  if (tagIds) prefill.tagIds = tagIds;
  const note = draft.note.trim();
  if (note) prefill.note = note;
  return { prefill };
}

// ---- 範本 ----

export const TEMPLATE_NAME_MAX_LENGTH = 20;

/** 新增或改名前的檢查；不合法回錯誤訊息。名稱不分大小寫不可重複（列表上才分得出來） */
export function validateTemplateName(
  name: string,
  templates: readonly TransactionTemplate[],
  selfId?: ID,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "請輸入範本名稱";
  if (trimmed.length > TEMPLATE_NAME_MAX_LENGTH) {
    return `範本名稱最多 ${TEMPLATE_NAME_MAX_LENGTH} 個字`;
  }
  const key = trimmed.toLowerCase();
  if (templates.some((t) => t.id !== selfId && t.name.trim().toLowerCase() === key)) {
    return `已經有「${trimmed}」這個範本`;
  }
  return null;
}

/** 範本預設名稱：備註，沒有就用分類名稱，再沒有就用類型 */
export function suggestTemplateName(
  prefill: TransactionPrefill,
  categories: readonly Category[],
): string {
  if (prefill.note) return prefill.note.slice(0, TEMPLATE_NAME_MAX_LENGTH);
  const category = categories.find((c) => c.id === prefill.categoryId);
  if (category) return category.name;
  return prefill.type === "transfer" ? "轉帳" : prefill.type === "income" ? "收入" : "支出";
}

export function sortTemplates(templates: readonly TransactionTemplate[]): TransactionTemplate[] {
  return [...templates].sort(compareBySortOrder);
}

export function nextTemplateSortOrder(
  templates: readonly Pick<TransactionTemplate, "sortOrder">[],
) {
  return templates.reduce((max, t) => Math.max(max, t.sortOrder + 1), 0);
}
