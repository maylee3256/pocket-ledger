/**
 * 記帳表單（T01）的規則：草稿 ↔ 交易、可選的帳戶與分類、收支加總。
 * 畫面只負責收集輸入與存檔，驗證全部在這裡，才能用單元測試鎖住「轉帳不計入收支；金額存整數」。
 */
import dayjs from "dayjs";
import type {
  Account,
  Category,
  CategoryKind,
  CurrencyCode,
  ID,
  ISODate,
  TimeOfDay,
  Transaction,
  TransactionType,
} from "../interface/ledger";
import { isRegularAccount, selectableAccounts } from "./accounts";
import { amountEvaluationMessage, amountToInput, evaluateAmountInput } from "./amountInput";
import { convertAmount, normalizeRateInput, RATE_INPUT_HINT } from "./currency";
import {
  buildCategoryTree,
  CONTAINER_CATEGORY_MESSAGE,
  isCategoryArchived,
  isContainerCategory,
  type CategoryNode,
} from "./categories";
import { DEFAULT_FEE_CATEGORY_ID } from "./defaultLedgerData";
import {
  clearForeignSpend,
  evaluateForeignSpend,
  foreignSpendDraftOf,
  isForeignSpend,
  type ForeignSpendDraft,
} from "./foreignSpend";
import { isValidTimeOfDay } from "./ledgerIntegrity";
import { normalizeTagIds } from "./tags";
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
  /** 只有轉帳使用（T03）：手續費的鍵盤輸入字串，空白或 0 代表沒有手續費；幣別同轉出帳戶 */
  feeInput: string;
  /** 手續費支出的分類；空字串代表用 defaultFeeCategoryId 找到的預設分類 */
  feeCategoryId: ID | "";
  /**
   * T13：外幣帳戶的匯率輸入（1 單位帳戶幣別 = ? 主幣別）。外幣收支、外幣轉帳的手續費才用；
   * 主幣別帳戶時忽略。
   */
  rateInput: string;
  /** T13：跨幣別轉帳的轉入金額（轉入帳戶幣別的鍵盤字串）；同幣別轉帳時忽略 */
  toAmountInput: string;
  /**
   * X04 專案；空字串代表不屬於任何專案（修改時清空就刪掉原本的 projectId）。
   * 可選：沒給（undefined）時沿用 base 原本的 projectId，不認得專案的呼叫端不會意外清掉它。
   */
  projectId?: ID | "";
  /**
   * T06 標籤；空陣列代表沒有標籤（修改時清空就刪掉原本的 tagIds）。
   * 可選：沒給（undefined）時沿用 base 原本的 tagIds，規則同 projectId。
   */
  tagIds?: ID[];
  /**
   * T16 主幣別帳戶的外幣消費（dataTransfer/foreignSpend.ts）：有值時 amountInput 是主幣別消費金額（不含手續費），
   * 原始金額與手續費在這裡。undefined 代表一般的主幣別收支；外幣帳戶與轉帳時忽略。
   */
  foreign?: ForeignSpendDraft;
}

export type TransactionDraftErrors = Partial<
  Record<
    | "amount"
    | "accountId"
    | "toAccountId"
    | "categoryId"
    | "date"
    | "time"
    | "note"
    | "fee"
    | "feeCategoryId"
    | "rate"
    | "toAmount"
    | "originalAmount"
    | "foreignFee",
    string
  >
>;

/** 手續費支出的備註，明細與關鍵字搜尋看得出是哪來的 */
export const TRANSFER_FEE_NOTE = "轉帳手續費";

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
 * 記帳時可選的帳戶（排除已封存、X03 往來對象與 D04 餘額調整帳戶）。編輯既有交易時把原本的轉出、轉入帳戶都當成 keepId，
 * 已封存或是往來對象（在明細點開一筆借還款）也仍顯示，表單才選得回原值。
 */
export function transactionAccountOptions(
  accounts: readonly Account[],
  keepIds: readonly (ID | undefined)[] = [],
): Account[] {
  const keep = new Set(keepIds.filter((id): id is ID => !!id));
  return accounts
    .filter((a) => (!a.archived && isRegularAccount(a)) || keep.has(a.id))
    .sort(compareBySortOrder);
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
    /** T13：外幣帳戶的預設匯率（例如 currency.ts 的 defaultRateFor）；主幣別帳戶不會呼叫 */
    rateFor?: (currency: CurrencyCode) => string;
    /** 主幣別；沒給視為 DEFAULT_PRIMARY_CURRENCY */
    primaryCurrency?: CurrencyCode;
  } = {},
): TransactionDraft {
  const now = options.now ?? new Date();
  const selectable = selectableAccounts(accounts);
  const account = selectable.find((a) => a.id === options.preferredAccountId) ?? selectable[0];
  const accountId = account?.id ?? "";
  const primary = options.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  return {
    type: options.type ?? "expense",
    amountInput: "",
    accountId,
    toAccountId: selectable.find((a) => a.id !== accountId)?.id ?? "",
    categoryId: "",
    date: options.today ?? todayISO(now),
    time: options.time ?? currentTimeOfDay(now),
    note: "",
    feeInput: "",
    feeCategoryId: "",
    rateInput:
      account && account.currency !== primary ? (options.rateFor?.(account.currency) ?? "") : "",
    toAmountInput: "",
    projectId: "",
    tagIds: [],
  };
}

/**
 * 既有交易 → 草稿（L04 編輯用）；金額依帳戶幣別換回鍵盤字串。
 * 轉帳有手續費時把手續費支出（findTransferFee 找到的）一起傳進來，草稿才帶得回手續費與其分類。
 */
export function draftFromTransaction(
  tx: Transaction,
  accounts: readonly Account[],
  fee?: Transaction,
): TransactionDraft {
  const currency = accounts.find((a) => a.id === tx.accountId)?.currency;
  const toInput = (amount: number) => (currency ? amountToInput(amount, currency) : String(amount));
  const toCurrency = accounts.find((a) => a.id === tx.toAccountId)?.currency;
  // T16：外幣消費的 amountInput 是不含手續費的主幣別消費
  const foreignSpend =
    tx.type !== "transfer" && currency && isForeignSpend(tx)
      ? foreignSpendDraftOf(tx, currency)
      : undefined;
  return {
    type: tx.type,
    amountInput: foreignSpend ? foreignSpend.amountInput : toInput(tx.amount),
    accountId: tx.accountId,
    toAccountId: tx.toAccountId ?? "",
    categoryId: tx.categoryId ?? "",
    date: tx.date,
    // 舊資料沒有時間就維持空白，不自動補上現在時間
    time: tx.time ?? "",
    note: tx.note ?? "",
    feeInput: fee ? toInput(fee.amount) : "",
    feeCategoryId: fee?.categoryId ?? "",
    // 收支用自己的匯率；轉帳本身不存匯率，手續費（外幣轉出帳戶）才有
    rateInput: tx.rate ?? fee?.rate ?? "",
    toAmountInput:
      tx.toAmount !== undefined && toCurrency ? amountToInput(tx.toAmount, toCurrency) : "",
    projectId: tx.projectId ?? "",
    tagIds: tx.tagIds ? [...tx.tagIds] : [],
    ...(foreignSpend?.foreign ? { foreign: foreignSpend.foreign } : {}),
  };
}

/** 轉帳的手續費支出（T03）；沒有回 undefined。L04 修改／刪除轉帳時用它一起處理 */
export function findTransferFee(
  transferId: ID,
  transactions: readonly Transaction[],
): Transaction | undefined {
  return transactions.find((t) => t.feeForTransferId === transferId);
}

/** 收款／還款的銷帳差額（X07）；沒有回 undefined。修改／刪除那筆轉帳時用它一起處理 */
export function findDebtSettlement(
  transferId: ID,
  transactions: readonly Transaction[],
): Transaction | undefined {
  return transactions.find((t) => t.settlementForTransferId === transferId);
}

/**
 * 手續費支出預設的分類：F04 預設的「其他支出 › 手續費」；沒有（F04 之前就建好資料庫、刪掉或封存了）
 * 就找名稱叫「手續費」且可選的支出分類；都沒有回空字串，表單要求使用者自己選一個。
 */
export function defaultFeeCategoryId(categories: readonly Category[]): ID | "" {
  const usable = (c: Category | undefined) =>
    !!c &&
    c.kind === "expense" &&
    !isCategoryArchived(c, categories) &&
    !isContainerCategory(c.id, categories);
  const byId = categories.find((c) => c.id === DEFAULT_FEE_CATEGORY_ID);
  if (usable(byId)) return byId!.id;
  return categories.find((c) => c.name.trim() === "手續費" && usable(c))?.id ?? "";
}

/** 草稿實際要用的手續費分類：使用者選的優先，否則用預設 */
export function resolveFeeCategoryId(
  draft: Pick<TransactionDraft, "feeCategoryId">,
  categories: readonly Category[],
): ID | "" {
  return draft.feeCategoryId || defaultFeeCategoryId(categories);
}

/** 手續費欄沒填或只填 0 都視為沒有手續費 */
export function hasFeeInput(feeInput: string): boolean {
  return !/^[0.]*$/.test(feeInput);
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
  /**
   * 修改轉帳時原本的手續費支出（findTransferFee）：保留它的 id、createdAt；
   * 這次清掉手續費或改成收支時，它會出現在結果的 deleteIds。
   */
  existingFee?: Transaction;
  /** updatedAt；測試可固定 */
  now?: number;
  /** T13 主幣別（appConfig.defaultCurrency）；沒給視為 DEFAULT_PRIMARY_CURRENCY */
  primaryCurrency?: CurrencyCode;
}

/**
 * 呼叫端沒給主幣別時的預設值，跟 appConfig.defaultCurrency 相同。
 * dataTransfer 是純函式、不讀設定檔，畫面一律明確傳 appConfig.defaultCurrency。
 */
export const DEFAULT_PRIMARY_CURRENCY: CurrencyCode = "TWD";

export type TransactionFromDraftResult =
  | {
      transaction: Transaction;
      /** T03：轉帳的手續費支出；要跟 transaction 在同一次寫入存檔（LedgerSource.saveTransactions） */
      fee?: Transaction;
      /** 要在同一次寫入刪掉的交易 id（被清掉的舊手續費） */
      deleteIds: ID[];
      errors?: undefined;
    }
  | {
      transaction?: undefined;
      fee?: undefined;
      deleteIds?: undefined;
      errors: TransactionDraftErrors;
    };

/**
 * 草稿 → 交易。金額換成整數最小單位（依轉出帳戶幣別）；轉帳不帶 categoryId，收支不帶 toAccountId。
 * 規則：
 * - 金額可以是算式（T02），依 evaluateAmountInput 算出並捨入到最小單位；
 *   結果必須是正的安全整數，運算元的小數位數不能超過該幣別，除以 0 也是錯誤。
 * - 帳戶、分類必須存在且可選（未封存）；編輯時原本的值例外。
 * - 收支必須有同 kind 的分類；轉帳的轉出與轉入不可相同。
 * - T13 外幣收支：必須有匯率（rateInput，1 單位帳戶幣別 = ? 主幣別），存成 rate（標準化字串），
 *   並把 amount × rate 四捨五入成主幣別整數存進 baseAmount（currency.ts 的 convertAmount）；之後不再重算。
 *   主幣別帳戶不存 rate／baseAmount（改帳戶時會清掉舊值）。
 * - T13 跨幣別轉帳：amount 是轉出帳戶幣別，另外必須輸入轉入金額（toAmountInput，轉入帳戶幣別，
 *   規則同金額），存成 toAmount；同幣別轉帳不存 toAmount。轉帳本身不計入收支，不存 rate／baseAmount。
 * - 時間（T05）可留空；有填必須是 HH:mm。空白時不存 time 欄位（比照備註），修改時清空就刪掉。
 * - 專案（X04）可留空；空字串時不存 projectId，修改時清空就刪掉；draft.projectId 是 undefined 時沿用 base。
 * - 標籤（T06）同專案：空陣列不存 tagIds、undefined 沿用 base；手續費跟著轉帳的專案與標籤。
 *   專案是否封存由選單（selectableProjects）把關。
 * - 轉帳手續費（T03）：有填就另外產生一筆轉出帳戶的支出（fee），金額規則同上、幣別同轉出帳戶；
 *   日期、時間同轉帳，feeForTransferId 指向轉帳。新增時 id 是「轉帳 id + "-fee"」，
 *   所以連按兩次確認也只會寫同一筆。分類用 resolveFeeCategoryId，必須是可選的支出分類。
 *   轉帳本身的 amount 不含手續費：轉出帳戶共減少 amount + fee，轉入帳戶增加 amount（跨幣別為 toAmount）。
 *   轉出帳戶是外幣時手續費也是外幣支出，一樣要匯率，存 rate／baseAmount。
 * - T16 外幣消費（draft.foreign，只有主幣別帳戶的收支）：amountInput 是主幣別消費、必填；
 *   原始金額必填、手續費選填，規則見 foreignSpend.ts。amount 存消費 ＋ 手續費（主幣別）。
 *   沒有 draft.foreign、換成外幣帳戶或轉帳時，清掉原本的外幣消費欄位。
 */
export function transactionFromDraft(
  draft: TransactionDraft,
  ctx: TransactionFromDraftContext,
): TransactionFromDraftResult {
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
    }
  }
  const primaryCurrency = ctx.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  const crossCurrency = !!account && !!toAccount && toAccount.currency !== account.currency;

  let toAmount: number | null = null;
  if (crossCurrency && toAccount) {
    const result = evaluateAmountInput(draft.toAmountInput, toAccount.currency);
    if (result.error) {
      errors.toAmount = /^0*\.?0*$/.test(draft.toAmountInput)
        ? `請輸入轉入金額（${toAccount.currency}）`
        : `轉入金額：${amountEvaluationMessage(result.error, toAccount.currency)}`;
    } else {
      toAmount = result.amount;
    }
  }

  // T16：主幣別帳戶的收支才能記外幣消費
  const foreignSpendDraft =
    !isTransfer && draft.foreign && account && account.currency === primaryCurrency
      ? draft.foreign
      : undefined;

  let amount: number | null = null;
  if (account) {
    const result = evaluateAmountInput(draft.amountInput, account.currency);
    if (result.error) {
      // 只輸入 0（"0"、"0.00"）跟沒輸入一樣，提示「請輸入金額」比「必須大於 0」直覺
      errors.amount = /^0*\.?0*$/.test(draft.amountInput)
        ? foreignSpendDraft
          ? `請輸入${account.currency}金額`
          : "請輸入金額"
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
    } else if (
      category.id !== base.categoryId &&
      isContainerCategory(category.id, ctx.categories)
    ) {
      // 舊交易原本就記在主分類上、這次沒換分類時照樣放行，跟封存的例外一致
      errors.categoryId = CONTAINER_CATEGORY_MESSAGE;
    }
  }

  if (!isValidISODate(draft.date)) errors.date = "請選擇日期";
  if (draft.time !== "" && !isValidTimeOfDay(draft.time)) errors.time = "時間格式不正確";

  const note = draft.note.trim();
  if (note.length > TRANSACTION_NOTE_MAX_LENGTH) {
    errors.note = `備註最多 ${TRANSACTION_NOTE_MAX_LENGTH} 個字`;
  }

  let feeAmount: number | null = null;
  let feeCategoryId: ID | "" = "";
  if (isTransfer && hasFeeInput(draft.feeInput) && account) {
    const result = evaluateAmountInput(draft.feeInput, account.currency);
    if (result.error)
      errors.fee = `手續費：${amountEvaluationMessage(result.error, account.currency)}`;
    else feeAmount = result.amount;

    feeCategoryId = resolveFeeCategoryId(draft, ctx.categories);
    const category = ctx.categories.find((c) => c.id === feeCategoryId);
    if (!category || category.kind !== "expense") {
      errors.feeCategoryId = "請選擇手續費的分類";
    } else if (
      category.id !== ctx.existingFee?.categoryId &&
      isCategoryArchived(category, ctx.categories)
    ) {
      errors.feeCategoryId = "這個分類已封存，請改選其他分類";
    } else if (
      category.id !== ctx.existingFee?.categoryId &&
      isContainerCategory(category.id, ctx.categories)
    ) {
      errors.feeCategoryId = CONTAINER_CATEGORY_MESSAGE;
    }
  }

  // 外幣帳戶的收支或手續費支出需要匯率
  const foreignAccount = !!account && account.currency !== primaryCurrency;
  const needsRate = foreignAccount && (!isTransfer || feeAmount !== null || !!errors.fee);
  let rate: string | null = null;
  if (needsRate) {
    rate = normalizeRateInput(draft.rateInput);
    if (rate === null) {
      errors.rate =
        draft.rateInput.trim() === ""
          ? `請輸入匯率（1 ${account!.currency} = ? ${primaryCurrency}）`
          : RATE_INPUT_HINT;
    }
  }

  let foreignSpend: ReturnType<typeof evaluateForeignSpend> | undefined;
  if (foreignSpendDraft) {
    foreignSpend = evaluateForeignSpend(foreignSpendDraft, amount, primaryCurrency);
    if (foreignSpend.errors) Object.assign(errors, foreignSpend.errors);
    else if (amount !== null && !Number.isSafeInteger(amount + foreignSpend.fee)) {
      errors.foreignFee = "金額太大";
    }
  }

  if (Object.keys(errors).length > 0 || !account || amount === null) {
    return { errors };
  }
  /** 外幣金額換算成主幣別；needsRate 時 rate 一定有值 */
  const toBase = (value: number) => convertAmount(value, account.currency, rate!, primaryCurrency)!;

  const transaction: Transaction = {
    ...base,
    type: draft.type,
    amount: amount + (foreignSpend?.fee ?? 0),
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
  delete transaction.rate;
  delete transaction.baseAmount;
  delete transaction.toAmount;
  clearForeignSpend(transaction);
  if (draft.projectId !== undefined) delete transaction.projectId;
  if (isTransfer && toAccount) transaction.toAccountId = toAccount.id;
  if (isTransfer && crossCurrency && toAmount !== null) transaction.toAmount = toAmount;
  if (!isTransfer && rate !== null) {
    transaction.rate = rate;
    transaction.baseAmount = toBase(amount);
  }
  if (foreignSpend?.fields) Object.assign(transaction, foreignSpend.fields);
  if (kind) transaction.categoryId = draft.categoryId;
  if (draft.time) transaction.time = draft.time;
  if (note) transaction.note = note;
  if (draft.projectId) transaction.projectId = draft.projectId;
  if (draft.tagIds !== undefined) {
    delete transaction.tagIds;
    const tagIds = normalizeTagIds(draft.tagIds);
    if (tagIds) transaction.tagIds = tagIds;
  }
  // 手續費支出被改成收入或轉帳後就不再是手續費，不留關聯
  if (draft.type !== "expense") delete transaction.feeForTransferId;
  // X07：銷帳差額被改成轉帳後就不再是差額，不留關聯
  if (isTransfer) delete transaction.settlementForTransferId;
  // X02：分期只用在收支，改成轉帳後就不再屬於那一組
  if (isTransfer) delete transaction.installment;

  const { existingFee } = ctx;
  let fee: Transaction | undefined;
  if (feeAmount !== null && feeCategoryId) {
    fee = {
      ...(existingFee ?? {}),
      id: existingFee?.id ?? `${transaction.id}-fee`,
      type: "expense",
      amount: feeAmount,
      accountId: account.id,
      categoryId: feeCategoryId,
      date: transaction.date,
      note: existingFee?.note ?? TRANSFER_FEE_NOTE,
      feeForTransferId: transaction.id,
      createdAt: existingFee?.createdAt ?? transaction.createdAt,
      updatedAt: transaction.updatedAt,
    };
    delete fee.toAccountId;
    delete fee.time;
    delete fee.toAmount;
    delete fee.rate;
    delete fee.baseAmount;
    if (rate !== null) {
      fee.rate = rate;
      fee.baseAmount = toBase(feeAmount);
    }
    if (transaction.time) fee.time = transaction.time;
    // X04：手續費跟著轉帳的專案（例如旅行中換匯的手續費算旅費）；轉帳本身不計入專案收支，手續費會
    delete fee.projectId;
    if (transaction.projectId) fee.projectId = transaction.projectId;
    // T06：標籤也跟著轉帳（例如「旅行」的換匯手續費），R06 標籤排行才算得到這筆支出
    delete fee.tagIds;
    if (transaction.tagIds) fee.tagIds = [...transaction.tagIds];
  }
  const deleteIds = existingFee && !fee ? [existingFee.id] : [];
  return { transaction, fee, deleteIds };
}

export interface IncomeExpenseSummary {
  income: number;
  expense: number;
  /** 收入 − 支出 */
  net: number;
}

/**
 * 收支加總（L01 本月收支、R01 月總覽用）。轉帳只是錢在自己帳戶之間移動，不計入收入或支出。
 * T12 退款（refundOfId）不算收入，而是從支出扣掉（淨額），規則同 currency.ts 的 incomeExpenseEffect。
 * 金額是整數最小單位，只做整數加減。注意：不同幣別的金額直接相加沒有意義，
 * 這裡只給同一幣別的交易用；多幣別要換算成主幣別請用 currency.ts 的 sumIncomeExpenseInBase。
 */
export function sumIncomeExpense(transactions: readonly Transaction[]): IncomeExpenseSummary {
  let income = 0;
  let expense = 0;
  for (const tx of transactions) {
    if (tx.type === "income" && tx.refundOfId) expense -= tx.amount;
    else if (tx.type === "income") income += tx.amount;
    else if (tx.type === "expense") expense += tx.amount;
  }
  return { income, expense, net: income - expense };
}
