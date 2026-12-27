/**
 * 「用初始值開新表單」（TransactionFormProvider 的 openNew）的純函式。
 *
 * 初始值（TransactionPrefill）→ 表單草稿的規則：
 * - 日期一律今天、時間一律現在（T10 複製一筆是記成今天的新交易）。
 * - 帳戶：初始值的帳戶可選（未封存、不是往來對象等）就用它，否則用上一次的帳戶或第一個（同新增）。
 *   轉帳的轉入帳戶同理，跟轉出相同時換成另一個可選帳戶。
 * - 分類：存在、kind 跟類型相符、沒封存才帶入，否則留空讓使用者選（存檔時會要求）。
 * - 專案、標籤：已封存的專案、已刪除的標籤略過（sanitizePrefill，由呼叫端給專案與標籤清單）。
 * - 匯率不在初始值裡：外幣帳戶一律帶「同幣別上一次的匯率」（rateFor），跟新增一樣。
 * - 金額依帳戶幣別換回鍵盤字串；轉入金額只有跨幣別轉帳才帶。
 * - 轉帳手續費（T03）帶回手續費金額與分類，存檔時照樣另記一筆支出。
 * - T16 外幣消費（原始幣別、原始金額、海外手續費）跟著帶，只用在主幣別帳戶的收支。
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
} from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { amountToInput } from "./amountInput";
import { isCategoryArchived } from "./categories";
import { FOREIGN_SPEND_KEYS, foreignSpendDraftOf, isForeignSpend } from "./foreignSpend";
import { normalizeTagIds } from "./tags";
import {
  categoryKindOf,
  DEFAULT_PRIMARY_CURRENCY,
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
  // T16：外幣消費只帶進主幣別帳戶的收支；帳戶換成外幣帳戶時就當一般收支（金額照樣帶）
  const primary = options.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  if (prefill.type !== "transfer" && account?.currency === primary && isForeignSpend(prefill)) {
    const { amountInput, foreign } = foreignSpendDraftOf(prefill, primary);
    draft.amountInput = amountInput;
    draft.foreign = foreign;
  }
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
  } else {
    if (tx.categoryId) prefill.categoryId = tx.categoryId;
    if (isForeignSpend(tx)) {
      for (const key of FOREIGN_SPEND_KEYS) {
        if (tx[key] !== undefined) Object.assign(prefill, { [key]: tx[key] });
      }
    }
  }
  if (tx.projectId) prefill.projectId = tx.projectId;
  if (tx.tagIds?.length) prefill.tagIds = [...tx.tagIds];
  if (tx.note) prefill.note = tx.note;
  return prefill;
}
