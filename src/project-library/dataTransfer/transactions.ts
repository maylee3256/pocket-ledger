/**
 * 記帳表單（T01）的規則：草稿 ↔ 交易、可選的帳戶與分類、收支加總。
 * 畫面只負責收集輸入與存檔，驗證全部在這裡，才能用單元測試鎖住「轉帳不計入收支；金額存整數」。
 */
import dayjs from "dayjs";
import type {
  Account,
  Category,
  CategoryKind,
  ID,
  ISODate,
  TimeOfDay,
  Transaction,
  TransactionType,
} from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { amountEvaluationMessage, amountToInput, evaluateAmountInput } from "./amountInput";
import { buildCategoryTree, isCategoryArchived, type CategoryNode } from "./categories";
import { isValidTimeOfDay } from "./ledgerIntegrity";
import { compareBySortOrder } from "./transactionQuery";

export const TRANSACTION_TYPE_OPTIONS: readonly { value: TransactionType; label: string }[] = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
  { value: "transfer", label: "轉帳" },
];

export function transactionTypeLabel(type: TransactionType): string {
  return TRANSACTION_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;
}

/** 收支交易對應的分類 kind；轉帳不用分類，回 undefined */
export function categoryKindOf(type: TransactionType): CategoryKind | undefined {
  return type === "transfer" ? undefined : type;
}

export const TRANSACTION_NOTE_MAX_LENGTH = 100;

/** 表單草稿；金額是鍵盤輸入的字串（可以是 T02 的算式），存檔前才算出整數最小單位 */
export interface TransactionDraft {
  type: TransactionType;
  amountInput: string;
  accountId: ID | "";
  /** 只有轉帳使用 */
  toAccountId: ID | "";
  /** 只有收支使用；可以是主分類或子分類 */
  categoryId: ID | "";
  date: ISODate;
  /** HH:mm；空字串代表不記時間（T05） */
  time: TimeOfDay | "";
  note: string;
}

export type TransactionDraftErrors = Partial<
  Record<"amount" | "accountId" | "toAccountId" | "categoryId" | "date" | "time" | "note", string>
>;

export function todayISO(now: Date = new Date()): ISODate {
  return dayjs(now).format("YYYY-MM-DD");
}

/** 目前的當地時間 HH:mm */
export function currentTimeOfDay(now: Date = new Date()): TimeOfDay {
  return dayjs(now).format("HH:mm");
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // dayjs 會把 2026-02-30 進位成 3 月，格式化回來不同就是不存在的日期
  return dayjs(value).format("YYYY-MM-DD") === value;
}

/**
 * 記帳時可選的帳戶。編輯既有交易時把原本的轉出、轉入帳戶都當成 keepId，
 * 已封存也仍顯示，表單才選得回原值。
 */
export function transactionAccountOptions(
  accounts: readonly Account[],
  keepIds: readonly (ID | undefined)[] = [],
): Account[] {
  const keep = new Set(keepIds.filter((id): id is ID => !!id));
  return accounts.filter((a) => !a.archived || keep.has(a.id)).sort(compareBySortOrder);
}

/**
 * 記帳選單的兩層分類：排除封存（含「主分類封存 → 子分類視為封存」），依 sortOrder 排序。
 * keepId 是編輯中交易原本的分類：已封存仍顯示（連同它的主分類），表單才選得回原值。
 */
export function transactionCategoryOptions(
  categories: readonly Category[],
  kind: CategoryKind,
  keepId?: ID,
): CategoryNode[] {
  const kept = keepId ? categories.find((c) => c.id === keepId) : undefined;
  const keepParentId = kept?.parentId;
  return buildCategoryTree(categories, kind)
    .filter(
      (node) =>
        !node.category.archived || node.category.id === keepId || node.category.id === keepParentId,
    )
    .map((node) => ({
      ...node,
      children: node.children.filter(
        (c) => c.id === keepId || (!c.archived && !node.category.archived),
      ),
    }));
}

/**
 * 新增時的草稿：預設今天、現在的時間（T05：大多數人是當下記帳，帶現在時間同日排序才自然；
 * 補記以前的帳可以改或清空）、第一個可選帳戶（preferredAccountId 可選時優先，例如上一次用的帳戶），
 * 轉帳的轉入預設為另一個可選帳戶。
 */
export function newTransactionDraft(
  accounts: readonly Account[],
  options: {
    type?: TransactionType;
    /** 測試可固定；today / time 沒給時由它推算 */
    now?: Date;
    today?: ISODate;
    time?: TimeOfDay | "";
    preferredAccountId?: ID;
  } = {},
): TransactionDraft {
  const now = options.now ?? new Date();
  const selectable = selectableAccounts(accounts);
  const accountId =
    selectable.find((a) => a.id === options.preferredAccountId)?.id ?? selectable[0]?.id ?? "";
  return {
    type: options.type ?? "expense",
    amountInput: "",
    accountId,
    toAccountId: selectable.find((a) => a.id !== accountId)?.id ?? "",
    categoryId: "",
    date: options.today ?? todayISO(now),
    time: options.time ?? currentTimeOfDay(now),
    note: "",
  };
}

/** 既有交易 → 草稿（L04 編輯用）；金額依帳戶幣別換回鍵盤字串 */
export function draftFromTransaction(
  tx: Transaction,
  accounts: readonly Account[],
): TransactionDraft {
  const currency = accounts.find((a) => a.id === tx.accountId)?.currency;
  return {
    type: tx.type,
    amountInput: currency ? amountToInput(tx.amount, currency) : String(tx.amount),
    accountId: tx.accountId,
    toAccountId: tx.toAccountId ?? "",
    categoryId: tx.categoryId ?? "",
    date: tx.date,
    // 舊資料沒有時間就維持空白，不自動補上現在時間
    time: tx.time ?? "",
    note: tx.note ?? "",
  };
}

/**
 * 切換支出／收入／轉帳。分類的 kind 不同就清掉；切到轉帳時若轉入帳戶跟轉出相同，換成另一個可選帳戶。
 */
export function changeDraftType(
  draft: TransactionDraft,
  type: TransactionType,
  accounts: readonly Account[],
  categories: readonly Category[],
): TransactionDraft {
  const kind = categoryKindOf(type);
  const category = categories.find((c) => c.id === draft.categoryId);
  const next: TransactionDraft = {
    ...draft,
    type,
    categoryId: kind && category?.kind === kind ? draft.categoryId : "",
  };
  if (type === "transfer" && (next.toAccountId === "" || next.toAccountId === next.accountId)) {
    next.toAccountId = selectableAccounts(accounts).find((a) => a.id !== next.accountId)?.id ?? "";
  }
  return next;
}

export interface TransactionFromDraftContext {
  accounts: readonly Account[];
  categories: readonly Category[];
  /**
   * 新增時給 id 與 createdAt；修改時給原交易：保留 id、createdAt 與之後功能加的可選欄位（例如 projectId），
   * 原本的帳戶、分類即使已封存也仍可存（避免改備註卻因帳戶封存而存不了）。
   */
  base: Pick<Transaction, "id" | "createdAt"> & Partial<Transaction>;
  /** updatedAt；測試可固定 */
  now?: number;
}

/**
 * 草稿 → 交易。金額換成整數最小單位（依轉出帳戶幣別）；轉帳不帶 categoryId，收支不帶 toAccountId。
 * 規則：
 * - 金額可以是算式（T02），依 evaluateAmountInput 算出並捨入到最小單位；
 *   結果必須是正的安全整數，運算元的小數位數不能超過該幣別，除以 0 也是錯誤。
 * - 帳戶、分類必須存在且可選（未封存）；編輯時原本的值例外。
 * - 收支必須有同 kind 的分類；轉帳的轉出與轉入不可相同，且（T13 之前）必須同幣別。
 * - 時間（T05）可留空；有填必須是 HH:mm。空白時不存 time 欄位（比照備註），修改時清空就刪掉。
 */
export function transactionFromDraft(
  draft: TransactionDraft,
  ctx: TransactionFromDraftContext,
):
  | { transaction: Transaction; errors?: undefined }
  | { transaction?: undefined; errors: TransactionDraftErrors } {
  const errors: TransactionDraftErrors = {};
  const { base } = ctx;
  const isTransfer = draft.type === "transfer";

  const usableAccount = (id: ID | "", originalId: ID | undefined) => {
    const account = ctx.accounts.find((a) => a.id === id);
    if (!account) return undefined;
    return !account.archived || account.id === originalId ? account : undefined;
  };

  const account = usableAccount(draft.accountId, base.accountId);
  if (!account) errors.accountId = isTransfer ? "請選擇轉出帳戶" : "請選擇帳戶";

  let toAccount: Account | undefined;
  if (isTransfer) {
    toAccount = usableAccount(draft.toAccountId, base.toAccountId);
    if (!toAccount) errors.toAccountId = "請選擇轉入帳戶";
    else if (account && toAccount.id === account.id) {
      errors.toAccountId = "轉出與轉入帳戶不可相同";
    } else if (account && toAccount.currency !== account.currency) {
      errors.toAccountId = `跨幣別轉帳（${account.currency} → ${toAccount.currency}）尚未支援`;
    }
  }

  let amount: number | null = null;
  if (account) {
    const result = evaluateAmountInput(draft.amountInput, account.currency);
    if (result.error) {
      // 只輸入 0（"0"、"0.00"）跟沒輸入一樣，提示「請輸入金額」比「必須大於 0」直覺
      errors.amount = /^0*\.?0*$/.test(draft.amountInput)
        ? "請輸入金額"
        : amountEvaluationMessage(result.error, account.currency);
    } else {
      amount = result.amount;
    }
  } else if (draft.amountInput === "") {
    errors.amount = "請輸入金額";
  }

  const kind = categoryKindOf(draft.type);
  if (kind) {
    const category = ctx.categories.find((c) => c.id === draft.categoryId);
    if (!category || category.kind !== kind) {
      errors.categoryId = "請選擇分類";
    } else if (category.id !== base.categoryId && isCategoryArchived(category, ctx.categories)) {
      errors.categoryId = "這個分類已封存，請改選其他分類";
    }
  }

  if (!isValidISODate(draft.date)) errors.date = "請選擇日期";
  if (draft.time !== "" && !isValidTimeOfDay(draft.time)) errors.time = "時間格式不正確";

  const note = draft.note.trim();
  if (note.length > TRANSACTION_NOTE_MAX_LENGTH) {
    errors.note = `備註最多 ${TRANSACTION_NOTE_MAX_LENGTH} 個字`;
  }

  if (Object.keys(errors).length > 0 || !account || amount === null) {
    return { errors };
  }

  const transaction: Transaction = {
    ...base,
    type: draft.type,
    amount,
    accountId: account.id,
    date: draft.date,
    createdAt: base.createdAt,
    updatedAt: ctx.now ?? Date.now(),
  };
  // 改類型時清掉另一種類型才有的欄位，避免轉帳殘留分類或收支殘留轉入帳戶
  delete transaction.toAccountId;
  delete transaction.categoryId;
  delete transaction.note;
  delete transaction.time;
  if (isTransfer && toAccount) transaction.toAccountId = toAccount.id;
  if (kind) transaction.categoryId = draft.categoryId;
  if (draft.time) transaction.time = draft.time;
  if (note) transaction.note = note;
  return { transaction };
}

export interface IncomeExpenseSummary {
  income: number;
  expense: number;
  /** 收入 − 支出 */
  net: number;
}

/**
 * 收支加總（L01 本月收支、R01 月總覽用）。轉帳只是錢在自己帳戶之間移動，不計入收入或支出。
 * 金額是整數最小單位，只做整數加減。注意：不同幣別的金額直接相加沒有意義，
 * 呼叫端要先篩成同一幣別（T13 之後改成換算主幣別）。
 */
export function sumIncomeExpense(transactions: readonly Transaction[]): IncomeExpenseSummary {
  let income = 0;
  let expense = 0;
  for (const tx of transactions) {
    if (tx.type === "income") income += tx.amount;
    else if (tx.type === "expense") expense += tx.amount;
  }
  return { income, expense, net: income - expense };
}
