/**
 * 應收應付（X03）的規則：代墊、借入與部分還款，列出每個對象的未結金額。
 *
 * 資料模型（為什麼這樣做）：
 * - 每個往來對象是一個 type "debt" 的帳戶（同一個人不同幣別各一個），初始餘額 0。
 * - 代墊、借入、收款、還款都存成「一般帳戶 ⇄ 對象」的轉帳（Transaction type "transfer"）：
 *   錢只是在自己與對方之間移動，不是收入或支出，轉帳本來就不計入收支；兩邊餘額由 balance.ts 照常算出，
 *   刪除、修改、搜尋、帳戶明細、備份都直接沿用，不必新增資料表或升 Dexie／備份格式。
 * - 對象帳戶的餘額就是未結金額：正數＝對方欠我（應收），負數＝我欠對方（應付）。
 *   部分還款就是金額較小的一筆反向轉帳，未結金額自然減少；不用逐筆對應「這筆還的是哪一筆借款」。
 * - 同一個對象可以同時有代墊與借入，未結金額是兩者相抵的淨額（跟現實上「算一算誰欠誰」一致）。
 *   D04 匯入 MOZE 時，「應收款項」與「應付款項」若沒有指定對象，會分成兩個對象，維持兩邊各自的總額。
 * - 只允許同幣別：對象與付款帳戶幣別必須相同，未結金額才不必換匯。外幣借款就建該幣別的對象。
 * - 動作（代墊／還款、借入／收款）只決定轉帳方向；動作名稱寫進備註開頭，列表與搜尋看得出是哪一種。
 * - X07：記帳表單的「應收應付」類型也用這裡的規則；收款、還款可以「銷帳」：轉帳金額用未結金額讓對象歸零，
 *   實收（實付）跟它的差額另記一筆收支（Transaction.settlementForTransferId），例如多給的加班費、自付的手續費。
 *   這個表單開關已由 X08 取代，只在修改原本就有差額的舊紀錄時出現。
 * - X08：銷帳改在對象頁勾選紀錄互相抵銷（Transaction.debtClearingId），見檔案最後的「勾選銷帳」。
 */
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  ISODate,
  TimeOfDay,
  Transaction,
} from "../interface/ledger";
import { isDebtAccount, isRegularAccount, nextSortOrder as nextAccountSortOrder } from "./accounts";
import { amountEvaluationMessage, amountToInput, evaluateAmountInput } from "./amountInput";
import { accountBalances } from "./balance";
import { CONTAINER_CATEGORY_MESSAGE, isCategoryArchived, isContainerCategory } from "./categories";
import { convertAmount, normalizeRateInput, RATE_INPUT_HINT } from "./currency";
import { FOREIGN_SPEND_KEYS } from "./foreignSpend";
import { LedgerIntegrityError, isValidTimeOfDay } from "./ledgerIntegrity";
import { normalizeTagIds } from "./tags";
import { compareTransactionsDesc } from "./transactionQuery";
import {
  DEFAULT_PRIMARY_CURRENCY,
  isValidISODate,
  TRANSACTION_NOTE_MAX_LENGTH,
} from "./transactions";

export const COUNTERPARTY_NAME_MAX_LENGTH = 20;

/** 對象寫入前的檢查錯誤，訊息直接給使用者看 */
export class DebtRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "DebtRuleError";
  }
}

export type DebtAction = "lend" | "repay" | "borrow" | "collect";

/** out：錢從我的帳戶給對方（對象帳戶增加）；in：對方給我（對象帳戶減少） */
export type DebtDirection = "out" | "in";

export interface DebtActionOption {
  value: DebtAction;
  label: string;
  direction: DebtDirection;
  /** 表單上的說明 */
  hint: string;
}

export const DEBT_ACTION_OPTIONS: readonly DebtActionOption[] = [
  { value: "lend", label: "代墊", direction: "out", hint: "借錢或代墊給對方，對方多欠你" },
  { value: "collect", label: "收款", direction: "in", hint: "對方還你錢，可以只還一部分" },
  { value: "borrow", label: "借入", direction: "in", hint: "向對方借錢或對方代墊，你多欠對方" },
  { value: "repay", label: "還款", direction: "out", hint: "你還錢給對方，可以只還一部分" },
];

export function debtActionOption(action: DebtAction): DebtActionOption {
  return DEBT_ACTION_OPTIONS.find((o) => o.value === action)!;
}

export type DebtStatus = "receivable" | "payable" | "settled";

export function debtStatus(outstanding: number): DebtStatus {
  return outstanding > 0 ? "receivable" : outstanding < 0 ? "payable" : "settled";
}

export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = {
  receivable: "對方欠我",
  payable: "我欠對方",
  settled: "已結清",
};

/**
 * 新增時只提供代墊與收款。借入、還款仍是合法的動作：舊紀錄與匯入資料照常顯示、可以修改
 * （記帳表單修改那幾筆時才列出原本的動作）。
 */
export const NEW_DEBT_ACTIONS: readonly DebtAction[] = ["lend", "collect"];

/** 依未結金額建議的動作順序：對方欠我 → 先收款；其他情況先代墊 */
export function suggestedDebtActions(outstanding: number): DebtAction[] {
  return debtStatus(outstanding) === "receivable" ? ["collect", "lend"] : ["lend", "collect"];
}

export interface DebtSummary {
  account: Account;
  /** 未結金額（對象帳戶餘額，對象幣別最小單位）：正＝對方欠我，負＝我欠對方 */
  outstanding: number;
  /** 往來筆數 */
  count: number;
  /** 最近一筆往來的日期 */
  lastDate?: ISODate;
}

/**
 * 每個對象的未結金額。排序：未結清在前、已結清在後；同組依最近往來日期新的在前，再依名稱。
 * 封存的對象也列出（呼叫端決定要不要顯示）。
 */
export function summarizeDebts(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): DebtSummary[] {
  const debtAccounts = accounts.filter(isDebtAccount);
  const balances = accountBalances(debtAccounts, transactions);
  const stats = new Map<ID, { count: number; lastDate?: ISODate }>(
    debtAccounts.map((a) => [a.id, { count: 0 }]),
  );
  for (const tx of transactions) {
    for (const id of new Set([tx.accountId, tx.toAccountId])) {
      const s = id === undefined ? undefined : stats.get(id);
      if (!s) continue;
      s.count += 1;
      if (!s.lastDate || tx.date > s.lastDate) s.lastDate = tx.date;
    }
  }
  return debtAccounts
    .map((account) => ({
      account,
      outstanding: balances.get(account.id) ?? account.initialBalance,
      ...stats.get(account.id)!,
    }))
    .sort((a, b) => {
      const settledA = a.outstanding === 0 ? 1 : 0;
      const settledB = b.outstanding === 0 ? 1 : 0;
      if (settledA !== settledB) return settledA - settledB;
      const dateA = a.lastDate ?? "";
      const dateB = b.lastDate ?? "";
      if (dateA !== dateB) return dateA < dateB ? 1 : -1;
      return (
        a.account.name.localeCompare(b.account.name, "zh-Hant") ||
        (a.account.id < b.account.id ? -1 : 1)
      );
    });
}

export interface DebtTotals {
  currency: CurrencyCode;
  /** 應收合計（對方欠我，正數） */
  receivable: number;
  /** 應付合計（我欠對方，正數） */
  payable: number;
}

/** 依幣別加總應收、應付（不換匯；同幣別才相加），依幣別代碼排序、主幣別在前 */
export function debtTotals(
  summaries: readonly DebtSummary[],
  primaryCurrency: CurrencyCode,
): DebtTotals[] {
  const byCurrency = new Map<CurrencyCode, DebtTotals>();
  for (const { account, outstanding } of summaries) {
    let totals = byCurrency.get(account.currency);
    if (!totals) {
      totals = { currency: account.currency, receivable: 0, payable: 0 };
      byCurrency.set(account.currency, totals);
    }
    if (outstanding > 0) totals.receivable += outstanding;
    else totals.payable -= outstanding;
  }
  return [...byCurrency.values()].sort((a, b) =>
    a.currency === primaryCurrency
      ? -1
      : b.currency === primaryCurrency
        ? 1
        : a.currency < b.currency
          ? -1
          : 1,
  );
}

/** 對象名稱正規化：去頭尾空白、連續空白縮成一個 */
export function normalizeCounterpartyName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * 新增或改名對象前的檢查：名稱必填、不超過上限、同幣別的對象不重複（大小寫不計、含封存）。
 * 不同幣別可以同名（同一個人分別借了台幣與日圓）。
 */
export function validateCounterparty(
  draft: Pick<Account, "id" | "name" | "currency">,
  accounts: readonly Account[],
): void {
  const name = normalizeCounterpartyName(draft.name);
  if (!name) throw new DebtRuleError("請輸入對象名稱");
  if (name.length > COUNTERPARTY_NAME_MAX_LENGTH) {
    throw new DebtRuleError(`對象名稱最多 ${COUNTERPARTY_NAME_MAX_LENGTH} 個字`);
  }
  const key = name.toLowerCase();
  const duplicate = accounts.some(
    (a) =>
      isDebtAccount(a) &&
      a.id !== draft.id &&
      a.currency === draft.currency &&
      normalizeCounterpartyName(a.name).toLowerCase() === key,
  );
  if (duplicate) throw new DebtRuleError(`已經有 ${draft.currency} 的對象「${name}」`);
}

/** 新的往來對象帳戶；sortOrder 由呼叫端給（accounts.ts 的 nextSortOrder），跟一般帳戶共用編號 */
export function newCounterparty(input: {
  id: ID;
  name: string;
  currency: CurrencyCode;
  sortOrder: number;
}): Account {
  return {
    id: input.id,
    name: normalizeCounterpartyName(input.name),
    type: "debt",
    currency: input.currency,
    initialBalance: 0,
    archived: false,
    sortOrder: input.sortOrder,
  };
}

/**
 * 付款／收款可選的帳戶：與對象同幣別、未封存的一般帳戶（不含其他對象與餘額調整帳戶），依 sortOrder。
 * counterparty 省略（暫不指定對象）時不限幣別：「未指定」對象跟著選到的帳戶幣別走。
 */
export function debtPaymentAccounts(
  accounts: readonly Account[],
  counterparty?: Pick<Account, "currency">,
): Account[] {
  return accounts
    .filter(
      (a) =>
        !a.archived &&
        isRegularAccount(a) &&
        (!counterparty || a.currency === counterparty.currency),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
}

/*
 * 暫不指定對象：記帳當下還不知道是誰（或懶得建對象）時，記到每個幣別一個的「未指定」對象帳戶。
 * 資料模型不變，它就是一個普通的往來對象，對象頁照常列出未結金額；之後修改那筆紀錄改選真正的對象即可。
 * 表單上用 UNASSIGNED_COUNTERPARTY 代表這個選項，存檔時才依帳戶幣別找到（或建立）那個對象。
 */

/** 記帳表單「暫不指定」選項的值（不是帳戶 id） */
export const UNASSIGNED_COUNTERPARTY = "__unassigned__";

export const UNASSIGNED_COUNTERPARTY_NAME = "未指定";

/** 是不是「未指定」對象（依名稱：使用者自己建的「未指定」也算同一個） */
export function isUnassignedCounterparty(account: Pick<Account, "type" | "name">): boolean {
  return (
    isDebtAccount(account) &&
    normalizeCounterpartyName(account.name) === UNASSIGNED_COUNTERPARTY_NAME
  );
}

/** 某個幣別的「未指定」對象（含封存）；有多個時取 sortOrder 最前的 */
export function findUnassignedCounterparty(
  accounts: readonly Account[],
  currency: CurrencyCode,
): Account | undefined {
  return accounts
    .filter((a) => isUnassignedCounterparty(a) && a.currency === currency)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1))[0];
}

/**
 * 存檔用的「未指定」對象：已有就沿用（封存的會解除封存），沒有就新建。
 * save 為 true 時呼叫端要在寫入交易前先存這個帳戶。
 */
export function resolveUnassignedCounterparty(
  accounts: readonly Account[],
  currency: CurrencyCode,
  create: { id: ID; sortOrder: number },
): { account: Account; save: boolean } {
  const existing = findUnassignedCounterparty(accounts, currency);
  if (existing) {
    return existing.archived
      ? { account: { ...existing, archived: false }, save: true }
      : { account: existing, save: false };
  }
  return {
    account: newCounterparty({
      id: create.id,
      name: UNASSIGNED_COUNTERPARTY_NAME,
      currency,
      sortOrder: create.sortOrder,
    }),
    save: true,
  };
}

export interface DebtEntryDraft {
  action: DebtAction;
  /** 往來對象的帳戶 id；UNASSIGNED_COUNTERPARTY 是暫不指定（存到帳戶幣別的「未指定」對象） */
  counterpartyId: ID;
  /** 付款或收款的一般帳戶 */
  accountId: ID | "";
  /** 鍵盤輸入字串，可以是 T02 算式；銷帳時是實收（實付）金額 */
  amountInput: string;
  date: ISODate;
  time: TimeOfDay | "";
  note: string;
  /**
   * X07 銷帳（只有收款、還款）：轉帳金額改用未結金額，讓對象歸零；
   * 實收（實付）跟未結金額的差額另記一筆收支（settlementCategoryId 的分類）。
   */
  settle?: boolean;
  /** 銷帳差額的分類：多收或少付是收入分類，少收或多付是支出分類 */
  settlementCategoryId?: ID | "";
  /** 外幣對象的銷帳差額要匯率（1 單位對象幣別 = ? 主幣別），規則同記帳表單 */
  rateInput?: string;
  /** X04 專案；undefined 沿用 base，空字串清掉。銷帳差額跟著轉帳 */
  projectId?: ID | "";
  /** T06 標籤；undefined 沿用 base，空陣列清掉。銷帳差額跟著轉帳 */
  tagIds?: ID[];
}

export type DebtEntryErrors = Partial<
  Record<
    | "counterparty"
    | "account"
    | "amount"
    | "date"
    | "time"
    | "note"
    | "settle"
    | "settlementCategory"
    | "rate",
    string
  >
>;

/** 備註開頭的動作名稱與使用者備註之間的分隔 */
const NOTE_SEPARATOR = "・";

/** 銷帳差額那筆收支的備註 */
export const DEBT_SETTLEMENT_NOTE = "銷帳差額";

/** 存檔用的備註：「代墊」或「代墊・午餐代墊」 */
export function debtEntryNote(action: DebtAction, note: string): string {
  const label = debtActionOption(action).label;
  const trimmed = note.trim();
  return trimmed ? `${label}${NOTE_SEPARATOR}${trimmed}` : label;
}

/**
 * debtEntryNote 的反向：從備註開頭的動作名稱還原動作與使用者備註。
 * 動作名稱必須跟轉帳方向一致；沒有動作名稱（例如 D04 匯入的資料）就依方向：out 當代墊、in 當收款，備註整段保留。
 */
export function parseDebtEntryNote(
  note: string | undefined,
  direction: DebtDirection,
): { action: DebtAction; note: string } {
  // 「代墊」原本叫「借出」，舊資料的備註照樣認得
  const text = (note ?? "").replace(/^借出(?=・|$)/, debtActionOption("lend").label);
  for (const option of DEBT_ACTION_OPTIONS) {
    if (option.direction !== direction) continue;
    if (text === option.label) return { action: option.value, note: "" };
    if (text.startsWith(option.label + NOTE_SEPARATOR)) {
      return { action: option.value, note: text.slice(option.label.length + 1) };
    }
  }
  return { action: direction === "out" ? "lend" : "collect", note: text };
}

/** 交易若是跟往來對象之間的轉帳，回傳對象與另一邊的帳戶；不是回 undefined */
export function debtTransferParties(
  tx: Pick<Transaction, "type" | "accountId" | "toAccountId">,
  accounts: readonly Account[],
): { counterparty: Account; account?: Account; direction: DebtDirection } | undefined {
  if (tx.type !== "transfer") return undefined;
  const from = accounts.find((a) => a.id === tx.accountId);
  const to = accounts.find((a) => a.id === tx.toAccountId);
  if (to && isDebtAccount(to)) return { counterparty: to, account: from, direction: "out" };
  if (from && isDebtAccount(from)) return { counterparty: from, account: to, direction: "in" };
  return undefined;
}

/**
 * 記帳表單的對象選單：未封存的往來對象，依 sortOrder。
 * keepId 是修改中交易原本的對象：已封存仍列出，表單才選得回原值。
 * 「未指定」對象不列：表單用「暫不指定」選項代表它們（UNASSIGNED_COUNTERPARTY）。
 */
export function debtCounterpartyOptions(accounts: readonly Account[], keepId?: ID): Account[] {
  return accounts
    .filter(
      (a) => isDebtAccount(a) && !isUnassignedCounterparty(a) && (!a.archived || a.id === keepId),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
}

/** 這筆轉帳讓對象的未結金額變動多少（同幣別，轉入對象為正） */
export function debtTransferDelta(
  tx: Pick<Transaction, "amount" | "accountId" | "toAccountId">,
  counterpartyId: ID,
): number {
  if (tx.toAccountId === counterpartyId) return tx.amount;
  if (tx.accountId === counterpartyId) return -tx.amount;
  return 0;
}

/** 銷帳時要銷掉的欠款（正數）：收款看對方欠我多少，還款看我欠對方多少；其他動作或沒有欠款回 0 */
export function debtSettleableAmount(action: DebtAction, outstanding: number): number {
  if (action === "collect") return Math.max(0, outstanding);
  if (action === "repay") return Math.max(0, -outstanding);
  return 0;
}

/** 銷帳差額：實收（實付）− 欠款。回傳差額要記成收入還是支出，以及金額（正數）；沒有差額回 undefined */
export function debtSettlementDifference(
  action: DebtAction,
  actual: number,
  owed: number,
): { type: "income" | "expense"; amount: number } | undefined {
  const diff = actual - owed;
  if (diff === 0) return undefined;
  // 收款：多收是收入、少收是支出；還款：多付是支出、少付是收入
  const more = diff > 0;
  const type = (action === "collect") === more ? "income" : "expense";
  return { type, amount: Math.abs(diff) };
}

export type DebtEntryResult =
  | {
      transaction: Transaction;
      /** 暫不指定對象時新建（或解除封存）的「未指定」對象；呼叫端要在寫入交易前先存 */
      counterparty?: Account;
      /** X07 銷帳差額；跟 transaction 在同一次寫入存檔 */
      settlement?: Transaction;
      /** 要在同一次寫入刪掉的交易 id（這次不再需要的舊銷帳差額） */
      deleteIds: ID[];
      errors?: undefined;
    }
  | {
      transaction?: undefined;
      counterparty?: undefined;
      settlement?: undefined;
      deleteIds?: undefined;
      errors: DebtEntryErrors;
    };

export interface DebtEntryContext {
  accounts: readonly Account[];
  /** 銷帳差額的分類檢查用；沒有銷帳可省略 */
  categories?: readonly Category[];
  /** 新增時的 id；有 base 時用 base.id */
  id: ID;
  /** 暫不指定對象、而這個幣別還沒有「未指定」對象時，新建對象的 id；省略用「交易 id + "-counterparty"」 */
  counterpartyId?: ID;
  now?: number;
  /** 修改時的原交易：保留 id、createdAt、對帳狀態等表單沒動到的欄位 */
  base?: Transaction;
  /** 修改時原本的銷帳差額：保留 id、createdAt；這次不再有差額時放進 deleteIds */
  existingSettlement?: Transaction;
  /**
   * 對象目前的未結金額（不含正在修改的這一筆，見 debtTransferDelta），銷帳時才用。
   * 正＝對方欠我，負＝我欠對方。
   */
  outstanding?: number;
  /** 主幣別；沒給視為 DEFAULT_PRIMARY_CURRENCY */
  primaryCurrency?: CurrencyCode;
}

/**
 * 草稿 → 轉帳（＋銷帳差額）。out（代墊、還款）：一般帳戶 → 對象；in（借入、收款）：對象 → 一般帳戶。
 * 金額依對象幣別換成整數最小單位；兩邊幣別必須相同（所以不會有 toAmount）。
 *
 * X07 銷帳（settle，只有收款、還款）：轉帳金額＝要銷的欠款（debtSettleableAmount），對象歸零；
 * 實收（實付）跟欠款的差額另記一筆一般帳戶的收支（debtSettlementDifference），
 * 日期、時間、專案、標籤跟著轉帳，settlementForTransferId 指向轉帳。新增時 id 是「轉帳 id + "-settle"」，
 * 連按兩次確認也只會寫同一筆。一般帳戶的變動合計剛好等於實收（實付）。
 */
export function debtEntryFromDraft(draft: DebtEntryDraft, ctx: DebtEntryContext): DebtEntryResult {
  const errors: DebtEntryErrors = {};
  const { base } = ctx;
  const unassigned = draft.counterpartyId === UNASSIGNED_COUNTERPARTY;

  const account = ctx.accounts.find((a) => a.id === draft.accountId);
  const originalAccount =
    account && (account.id === base?.accountId || account.id === base?.toAccountId);
  const accountUsable =
    !!account && isRegularAccount(account) && (!account.archived || !!originalAccount);

  // 暫不指定：對象依帳戶幣別決定，所以要先有帳戶
  let counterparty: Account | undefined;
  let counterpartyToSave: Account | undefined;
  if (unassigned) {
    if (accountUsable) {
      const resolved = resolveUnassignedCounterparty(ctx.accounts, account.currency, {
        id: ctx.counterpartyId ?? `${base?.id ?? ctx.id}-counterparty`,
        sortOrder: nextAccountSortOrder(ctx.accounts),
      });
      counterparty = resolved.account;
      if (resolved.save) counterpartyToSave = resolved.account;
    }
  } else {
    counterparty = ctx.accounts.find((a) => a.id === draft.counterpartyId);
    if (!counterparty || !isDebtAccount(counterparty)) errors.counterparty = "找不到這個對象";
  }

  if (!accountUsable) {
    errors.account = "請選擇帳戶";
  } else if (counterparty && account.currency !== counterparty.currency) {
    errors.account = `帳戶幣別要跟對象相同（${counterparty.currency}）`;
  }

  let amount: number | null = null;
  if (counterparty) {
    const result = evaluateAmountInput(draft.amountInput, counterparty.currency);
    if (result.error) {
      errors.amount = /^0*\.?0*$/.test(draft.amountInput)
        ? "請輸入金額"
        : amountEvaluationMessage(result.error, counterparty.currency);
    } else {
      amount = result.amount;
    }
  }

  if (!isValidISODate(draft.date)) errors.date = "請選擇日期";
  if (draft.time !== "" && !isValidTimeOfDay(draft.time)) errors.time = "時間格式不正確";
  const note = debtEntryNote(draft.action, draft.note);
  if (note.length > TRANSACTION_NOTE_MAX_LENGTH) {
    errors.note = `備註太長（最多 ${TRANSACTION_NOTE_MAX_LENGTH} 個字，含動作名稱）`;
  }

  // X07 銷帳
  const settle = !!draft.settle && (draft.action === "collect" || draft.action === "repay");
  const owed = settle ? debtSettleableAmount(draft.action, ctx.outstanding ?? 0) : 0;
  if (settle && owed === 0) {
    errors.settle =
      draft.action === "collect" ? "對方目前沒有欠你，不能銷帳" : "你目前沒有欠對方，不能銷帳";
  }
  const difference =
    settle && owed > 0 && amount !== null
      ? debtSettlementDifference(draft.action, amount, owed)
      : undefined;
  const primaryCurrency = ctx.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  let rate: string | null = null;
  if (difference) {
    const category = ctx.categories?.find((c) => c.id === draft.settlementCategoryId);
    if (!category || category.kind !== difference.type) {
      errors.settlementCategory = `請選擇差額的${difference.type === "income" ? "收入" : "支出"}分類`;
    } else if (
      category.id !== ctx.existingSettlement?.categoryId &&
      isCategoryArchived(category, ctx.categories!)
    ) {
      errors.settlementCategory = "這個分類已封存，請改選其他分類";
    } else if (
      category.id !== ctx.existingSettlement?.categoryId &&
      isContainerCategory(category.id, ctx.categories!)
    ) {
      errors.settlementCategory = CONTAINER_CATEGORY_MESSAGE;
    }
    if (counterparty && counterparty.currency !== primaryCurrency) {
      rate = normalizeRateInput(draft.rateInput ?? "");
      if (rate === null) {
        errors.rate =
          (draft.rateInput ?? "").trim() === ""
            ? `請輸入匯率（1 ${counterparty.currency} = ? ${primaryCurrency}）`
            : RATE_INPUT_HINT;
      }
    }
  }

  if (Object.keys(errors).length > 0 || !counterparty || !account || amount === null) {
    return { errors };
  }
  const out = debtActionOption(draft.action).direction === "out";
  const now = ctx.now ?? Date.now();
  const transaction: Transaction = {
    ...(base ?? {}),
    id: base?.id ?? ctx.id,
    type: "transfer",
    amount: settle ? owed : amount,
    accountId: out ? account.id : counterparty.id,
    toAccountId: out ? counterparty.id : account.id,
    date: draft.date,
    note,
    createdAt: base?.createdAt ?? now,
    updatedAt: now,
  };
  // 原本可能是別種交易（例如一般轉帳改成借還款）：清掉轉帳用不到、或不再成立的欄位
  for (const key of [
    "time",
    "categoryId",
    "rate",
    "baseAmount",
    "toAmount",
    "feeForTransferId",
    "settlementForTransferId",
    "refundOfId",
    "installment",
    // T16 外幣消費只屬於收支
    ...FOREIGN_SPEND_KEYS,
  ] as const) {
    delete transaction[key];
  }
  if (draft.time) transaction.time = draft.time;
  if (draft.projectId !== undefined) {
    delete transaction.projectId;
    if (draft.projectId) transaction.projectId = draft.projectId;
  }
  if (draft.tagIds !== undefined) {
    delete transaction.tagIds;
    const tagIds = normalizeTagIds(draft.tagIds);
    if (tagIds) transaction.tagIds = tagIds;
  }

  const existing = ctx.existingSettlement;
  let settlement: Transaction | undefined;
  if (difference) {
    settlement = {
      ...(existing ?? {}),
      id: existing?.id ?? `${transaction.id}-settle`,
      type: difference.type,
      amount: difference.amount,
      accountId: account.id,
      categoryId: draft.settlementCategoryId as ID,
      date: transaction.date,
      note: existing?.note ?? DEBT_SETTLEMENT_NOTE,
      settlementForTransferId: transaction.id,
      createdAt: existing?.createdAt ?? transaction.createdAt,
      updatedAt: now,
    };
    for (const key of [
      "toAccountId",
      "time",
      "toAmount",
      "rate",
      "baseAmount",
      "projectId",
      "tagIds",
      "feeForTransferId",
      "refundOfId",
      "installment",
    ] as const) {
      delete settlement[key];
    }
    if (rate !== null) {
      settlement.rate = rate;
      settlement.baseAmount = convertAmount(
        difference.amount,
        account.currency,
        rate,
        primaryCurrency,
      )!;
    }
    if (transaction.time) settlement.time = transaction.time;
    if (transaction.projectId) settlement.projectId = transaction.projectId;
    if (transaction.tagIds) settlement.tagIds = [...transaction.tagIds];
  }
  const deleteIds = existing && !settlement ? [existing.id] : [];
  return { transaction, counterparty: counterpartyToSave, settlement, deleteIds };
}

/**
 * 既有的借還款轉帳 → 草稿（記帳表單修改用）。不是跟往來對象之間的轉帳回 undefined。
 * 有銷帳差額時 settle 為 true，金額還原成實收（實付）＝轉帳 ± 差額。
 */
export function debtDraftFromTransaction(
  tx: Transaction,
  accounts: readonly Account[],
  settlement?: Transaction,
): DebtEntryDraft | undefined {
  const parties = debtTransferParties(tx, accounts);
  if (!parties) return undefined;
  const { counterparty, account, direction } = parties;
  const { action, note } = parseDebtEntryNote(tx.note, direction);
  let actual = tx.amount;
  if (settlement) {
    // 收款多收（收入）、還款多付（支出）時實際金額比欠款多
    const more = (action === "collect") === (settlement.type === "income");
    actual += more ? settlement.amount : -settlement.amount;
  }
  return {
    action,
    counterpartyId: counterparty.id,
    accountId: account?.id ?? "",
    amountInput: amountToInput(actual, counterparty.currency),
    date: tx.date,
    time: tx.time ?? "",
    note,
    settle: !!settlement,
    settlementCategoryId: settlement?.categoryId ?? "",
    rateInput: settlement?.rate ?? "",
    projectId: tx.projectId ?? "",
    tagIds: tx.tagIds ? [...tx.tagIds] : [],
  };
}

/**
 * 收款／還款超過未結金額時的提示（不擋：可能真的多還，之後變成反方向的欠款）。
 * 回傳超過的金額（正數），沒超過回 0。
 */
export function debtOverpayment(action: DebtAction, outstanding: number, amount: number): number {
  if (action === "collect") return Math.max(0, amount - Math.max(0, outstanding));
  if (action === "repay") return Math.max(0, amount - Math.max(0, -outstanding));
  return 0;
}

/** 某個對象的往來紀錄（新的在前），給對象頁列表 */
export function counterpartyTransactions(
  counterpartyId: ID,
  transactions: readonly Transaction[],
): Transaction[] {
  return transactions
    .filter((t) => t.accountId === counterpartyId || t.toAccountId === counterpartyId)
    .sort(compareTransactionsDesc);
}

/**
 * 對象頁的往來紀錄（X07）：跟這個對象的轉帳（新的在前），有銷帳差額的緊接在那筆後面。
 * 差額記在一般帳戶上、不動對象的未結金額，所以只用來顯示；算餘額仍只用轉帳。
 */
export function counterpartyHistory(
  counterpartyId: ID,
  transactions: readonly Transaction[],
): Transaction[] {
  return counterpartyTransactions(counterpartyId, transactions).flatMap((transfer) => [
    transfer,
    ...transactions.filter((t) => t.settlementForTransferId === transfer.id),
  ]);
}

/* ───────────────────────── 勾選銷帳（X08） ─────────────────────────
 * 在對象頁勾選要互相抵銷的紀錄（代墊、收款……），按「銷帳」：
 * - 勾選的紀錄標上同一個 debtClearingId，列在「已銷帳」，不能再被勾選。
 * - 勾選合計（對方欠我的變化）不為 0 時，剩下的金額記成「對象帳戶上」的一筆收入或支出（也標同一個 id）：
 *   合計 > 0（對方還欠我，不收了）→ 支出；合計 < 0（我多收了）→ 收入。這組加起來對未結金額的影響是 0。
 *   錢早就由各筆代墊、收款在一般帳戶進出過，所以差額不動一般帳戶。
 * - 同組任何一筆被刪掉、或改動到它對未結金額的影響，整組解除銷帳（差額刪除、其他筆拿掉標記）。
 */

/** 這筆交易讓對象的未結金額變動多少：轉帳見 debtTransferDelta；記在對象帳戶上的收入為正、支出為負 */
export function debtBalanceEffect(
  tx: Pick<Transaction, "type" | "amount" | "accountId" | "toAccountId">,
  counterpartyId: ID,
): number {
  if (tx.type === "transfer") return debtTransferDelta(tx, counterpartyId);
  if (tx.accountId !== counterpartyId) return 0;
  return tx.type === "income" ? tx.amount : -tx.amount;
}

/** 可以勾選銷帳的紀錄：跟對象之間的轉帳、還沒銷帳（新的在前） */
export function clearableDebtEntries(
  counterpartyId: ID,
  transactions: readonly Transaction[],
): Transaction[] {
  return counterpartyTransactions(counterpartyId, transactions).filter(
    (t) => t.type === "transfer" && !t.debtClearingId,
  );
}

/** 勾選的合計（正＝對方還欠我）與要記的差額；合計為 0 沒有差額 */
export function debtClearingNet(
  counterpartyId: ID,
  selected: readonly Transaction[],
): { net: number; difference?: { type: "income" | "expense"; amount: number } } {
  const net = selected.reduce((sum, t) => sum + debtTransferDelta(t, counterpartyId), 0);
  if (net === 0) return { net };
  return { net, difference: { type: net > 0 ? "expense" : "income", amount: Math.abs(net) } };
}

export interface DebtClearingDraft {
  counterpartyId: ID;
  transactionIds: readonly ID[];
  /** 差額的分類；沒有差額時不用 */
  categoryId: ID | "";
  /** 差額那筆的日期 */
  date: ISODate;
  /** 外幣對象的差額要匯率（1 單位對象幣別 = ? 主幣別） */
  rateInput?: string;
}

export type DebtClearingErrors = Partial<
  Record<"selection" | "category" | "date" | "rate", string>
>;

export type DebtClearingResult =
  | {
      /** 標上 debtClearingId 的紀錄，加上差額（有的話），同一次寫入 */
      updated: Transaction[];
      difference?: Transaction;
      errors?: undefined;
    }
  | { updated?: undefined; difference?: undefined; errors: DebtClearingErrors };

/**
 * 勾選銷帳。clearingId 是這次銷帳的 id，也當差額那筆的 id（連按兩次確認只會寫同一筆）。
 * transactions 要是資料庫目前的內容。
 */
export function clearDebtEntries(
  draft: DebtClearingDraft,
  ctx: {
    accounts: readonly Account[];
    categories: readonly Category[];
    transactions: readonly Transaction[];
    clearingId: ID;
    now?: number;
    primaryCurrency?: CurrencyCode;
  },
): DebtClearingResult {
  const errors: DebtClearingErrors = {};
  const counterparty = ctx.accounts.find((a) => a.id === draft.counterpartyId);
  const ids = new Set(draft.transactionIds);
  const clearable = counterparty ? clearableDebtEntries(counterparty.id, ctx.transactions) : [];
  const selected = clearable.filter((t) => ids.has(t.id));
  if (!counterparty || !isDebtAccount(counterparty)) {
    errors.selection = "找不到這個對象";
  } else if (ids.size === 0) {
    errors.selection = "請勾選要銷帳的紀錄";
  } else if (selected.length !== ids.size) {
    errors.selection = "有紀錄已經銷帳或不屬於這個對象，請重新勾選";
  }
  const { difference } = counterparty
    ? debtClearingNet(counterparty.id, selected)
    : { difference: undefined };
  const primaryCurrency = ctx.primaryCurrency ?? DEFAULT_PRIMARY_CURRENCY;
  let rate: string | null = null;
  if (difference) {
    if (!isValidISODate(draft.date)) errors.date = "請選擇日期";
    const category = ctx.categories.find((c) => c.id === draft.categoryId);
    const kindLabel = difference.type === "income" ? "收入" : "支出";
    if (!category || category.kind !== difference.type) {
      errors.category = `請選擇差額的${kindLabel}分類`;
    } else if (isCategoryArchived(category, ctx.categories)) {
      errors.category = "這個分類已封存，請改選其他分類";
    } else if (isContainerCategory(category.id, ctx.categories)) {
      errors.category = CONTAINER_CATEGORY_MESSAGE;
    }
    if (counterparty && counterparty.currency !== primaryCurrency) {
      rate = normalizeRateInput(draft.rateInput ?? "");
      if (rate === null) {
        errors.rate =
          (draft.rateInput ?? "").trim() === ""
            ? `請輸入匯率（1 ${counterparty.currency} = ? ${primaryCurrency}）`
            : RATE_INPUT_HINT;
      }
    }
  }
  if (Object.keys(errors).length > 0 || !counterparty) return { errors };

  const now = ctx.now ?? Date.now();
  const updated = selected.map((t) => ({ ...t, debtClearingId: ctx.clearingId, updatedAt: now }));
  if (!difference) return { updated };
  const tx: Transaction = {
    id: ctx.clearingId,
    type: difference.type,
    amount: difference.amount,
    accountId: counterparty.id,
    categoryId: draft.categoryId as ID,
    date: draft.date,
    note: DEBT_SETTLEMENT_NOTE,
    debtClearingId: ctx.clearingId,
    createdAt: now,
    updatedAt: now,
  };
  if (rate !== null) {
    tx.rate = rate;
    tx.baseAmount = convertAmount(difference.amount, counterparty.currency, rate, primaryCurrency)!;
  }
  return { updated: [...updated, tx], difference: tx };
}

/**
 * 取消銷帳（或同組有一筆被刪、被改壞時）：同組紀錄拿掉 debtClearingId，差額刪除。
 * skipIds 是呼叫端自己要刪或要另外寫的交易，不放進 updated／deleteIds。
 * originals 是改動前的原樣（復原用）。
 */
export function releaseDebtClearing(
  clearingId: ID,
  transactions: readonly Transaction[],
  options: { now?: number; skipIds?: ReadonlySet<ID> } = {},
): { updated: Transaction[]; deleteIds: ID[]; originals: Transaction[] } {
  const now = options.now ?? Date.now();
  const skip = options.skipIds ?? new Set<ID>();
  const group = transactions.filter((t) => t.debtClearingId === clearingId && !skip.has(t.id));
  const updated: Transaction[] = [];
  const deleteIds: ID[] = [];
  for (const t of group) {
    if (t.type === "transfer") {
      const next = { ...t, updatedAt: now };
      delete next.debtClearingId;
      updated.push(next);
    } else {
      deleteIds.push(t.id);
    }
  }
  return { updated, deleteIds, originals: group };
}

/** 銷帳差額（勾選銷帳記在對象帳戶上的那筆收支） */
export function isDebtClearingDifference(
  tx: Pick<Transaction, "type" | "debtClearingId">,
): boolean {
  return !!tx.debtClearingId && tx.type !== "transfer";
}

/**
 * 修改一筆已銷帳的紀錄後，銷帳還成不成立：它對該對象未結金額的影響沒變（只改日期、備註、一般帳戶等）
 * 就保留；變了（金額、方向、對象、類型）就整組解除，回傳要一起寫的變更，after 也拿掉標記。
 * before 沒有 debtClearingId 回 undefined。
 */
export function debtClearingAfterEdit(
  before: Transaction,
  after: Transaction,
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  now: number = Date.now(),
): { transaction: Transaction; updated: Transaction[]; deleteIds: ID[] } | undefined {
  const clearingId = before.debtClearingId;
  if (!clearingId) return undefined;
  const counterpartyId = [before.accountId, before.toAccountId].find((id) =>
    accounts.some((a) => a.id === id && isDebtAccount(a)),
  );
  const intact =
    counterpartyId !== undefined &&
    before.type === after.type &&
    debtBalanceEffect(before, counterpartyId) === debtBalanceEffect(after, counterpartyId) &&
    (before.type === "transfer"
      ? !!debtTransferParties(after, accounts)
      : after.accountId === counterpartyId);
  if (intact) return undefined;
  const released = releaseDebtClearing(clearingId, transactions, {
    now,
    skipIds: new Set([before.id]),
  });
  const transaction = { ...after };
  delete transaction.debtClearingId;
  return { transaction, updated: released.updated, deleteIds: released.deleteIds };
}

/**
 * 紀錄屬於哪一次銷帳：自己的 debtClearingId；舊的 X07 銷帳差額跟著它的轉帳。
 * history 是 counterpartyHistory 的結果。
 */
function effectiveClearingIds(history: readonly Transaction[]): Map<ID, ID> {
  const byId = new Map<ID, ID>();
  for (const t of history) if (t.debtClearingId) byId.set(t.id, t.debtClearingId);
  for (const t of history) {
    const parent = t.settlementForTransferId && byId.get(t.settlementForTransferId);
    if (parent && !byId.has(t.id)) byId.set(t.id, parent);
  }
  return byId;
}

/** 對象頁「未銷帳」那段：還沒銷帳的紀錄（順序同 history） */
export function unclearedEntries(history: readonly Transaction[]): Transaction[] {
  const cleared = effectiveClearingIds(history);
  return history.filter((t) => !cleared.has(t.id));
}

export interface DebtClearingGroup {
  id: ID;
  /** 銷帳日：差額的日期；沒有差額時用組內最新的日期 */
  date: ISODate;
  /** 勾選銷帳的紀錄筆數（不含差額） */
  count: number;
  /** 組內全部紀錄（含差額），順序同 history */
  transactions: Transaction[];
}

/** 對象頁「已銷帳」那段：每次銷帳一組，新的在前 */
export function clearedGroups(history: readonly Transaction[]): DebtClearingGroup[] {
  const ids = effectiveClearingIds(history);
  const groups = new Map<ID, DebtClearingGroup>();
  for (const t of history) {
    const id = ids.get(t.id);
    if (!id) continue;
    let g = groups.get(id);
    if (!g) {
      g = { id, date: t.date, count: 0, transactions: [] };
      groups.set(id, g);
    }
    g.transactions.push(t);
    if (t.type === "transfer") g.count += 1;
    if (t.id === id) g.date = t.date;
  }
  for (const g of groups.values()) {
    if (!g.transactions.some((t) => t.id === g.id)) {
      g.date = g.transactions.reduce((d, t) => (t.date > d ? t.date : d), g.date);
    }
  }
  return [...groups.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
