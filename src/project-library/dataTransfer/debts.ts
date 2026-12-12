/**
 * 應收應付（X03）的規則：借出、借入與部分還款，列出每個對象的未結金額。
 *
 * 資料模型（為什麼這樣做）：
 * - 每個往來對象是一個 type "debt" 的帳戶（同一個人不同幣別各一個），初始餘額 0。
 * - 借出、借入、收款、還款都存成「一般帳戶 ⇄ 對象」的轉帳（Transaction type "transfer"）：
 *   錢只是在自己與對方之間移動，不是收入或支出，轉帳本來就不計入收支；兩邊餘額由 balance.ts 照常算出，
 *   刪除、修改、搜尋、帳戶明細、備份都直接沿用，不必新增資料表或升 Dexie／備份格式。
 * - 對象帳戶的餘額就是未結金額：正數＝對方欠我（應收），負數＝我欠對方（應付）。
 *   部分還款就是金額較小的一筆反向轉帳，未結金額自然減少；不用逐筆對應「這筆還的是哪一筆借款」。
 * - 同一個對象可以同時有借出與借入，未結金額是兩者相抵的淨額（跟現實上「算一算誰欠誰」一致）。
 *   D04 匯入 MOZE 時，「應收款項」與「應付款項」若沒有指定對象，會分成兩個對象，維持兩邊各自的總額。
 * - 只允許同幣別：對象與付款帳戶幣別必須相同，未結金額才不必換匯。外幣借款就建該幣別的對象。
 * - 動作（借出／還款、借入／收款）只決定轉帳方向；動作名稱寫進備註開頭，列表與搜尋看得出是哪一種。
 */
import type {
  Account,
  CurrencyCode,
  ID,
  ISODate,
  TimeOfDay,
  Transaction,
} from "../interface/ledger";
import { isDebtAccount, isRegularAccount } from "./accounts";
import { amountEvaluationMessage, evaluateAmountInput } from "./amountInput";
import { accountBalances } from "./balance";
import { LedgerIntegrityError, isValidTimeOfDay } from "./ledgerIntegrity";
import { compareTransactionsDesc } from "./transactionQuery";
import { isValidISODate, TRANSACTION_NOTE_MAX_LENGTH } from "./transactions";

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
  { value: "lend", label: "借出", direction: "out", hint: "借錢或代墊給對方，對方多欠你" },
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

/** 依未結金額建議的動作順序：對方欠我 → 先收款；我欠對方 → 先還款；結清 → 借出、借入 */
export function suggestedDebtActions(outstanding: number): DebtAction[] {
  switch (debtStatus(outstanding)) {
    case "receivable":
      return ["collect", "lend"];
    case "payable":
      return ["repay", "borrow"];
    case "settled":
      return ["lend", "borrow"];
  }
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

/** 付款／收款可選的帳戶：與對象同幣別、未封存的一般帳戶（不含其他對象與餘額調整帳戶），依 sortOrder */
export function debtPaymentAccounts(
  accounts: readonly Account[],
  counterparty: Pick<Account, "currency">,
): Account[] {
  return accounts
    .filter((a) => !a.archived && isRegularAccount(a) && a.currency === counterparty.currency)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
}

export interface DebtEntryDraft {
  action: DebtAction;
  counterpartyId: ID;
  /** 付款或收款的一般帳戶 */
  accountId: ID | "";
  /** 鍵盤輸入字串，可以是 T02 算式 */
  amountInput: string;
  date: ISODate;
  time: TimeOfDay | "";
  note: string;
}

export type DebtEntryErrors = Partial<
  Record<"counterparty" | "account" | "amount" | "date" | "time" | "note", string>
>;

/** 備註開頭的動作名稱與使用者備註之間的分隔 */
const NOTE_SEPARATOR = "・";

/** 存檔用的備註：「借出」或「借出・午餐代墊」 */
export function debtEntryNote(action: DebtAction, note: string): string {
  const label = debtActionOption(action).label;
  const trimmed = note.trim();
  return trimmed ? `${label}${NOTE_SEPARATOR}${trimmed}` : label;
}

export type DebtEntryResult =
  | { transaction: Transaction; errors?: undefined }
  | { transaction?: undefined; errors: DebtEntryErrors };

/**
 * 草稿 → 轉帳。out（借出、還款）：一般帳戶 → 對象；in（借入、收款）：對象 → 一般帳戶。
 * 金額依對象幣別換成整數最小單位；兩邊幣別必須相同（所以不會有 toAmount）。
 */
export function debtEntryFromDraft(
  draft: DebtEntryDraft,
  ctx: { accounts: readonly Account[]; id: ID; now?: number },
): DebtEntryResult {
  const errors: DebtEntryErrors = {};
  const counterparty = ctx.accounts.find((a) => a.id === draft.counterpartyId);
  if (!counterparty || !isDebtAccount(counterparty)) errors.counterparty = "找不到這個對象";

  const account = ctx.accounts.find((a) => a.id === draft.accountId);
  if (!account || !isRegularAccount(account) || account.archived) {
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

  if (Object.keys(errors).length > 0 || !counterparty || !account || amount === null) {
    return { errors };
  }
  const out = debtActionOption(draft.action).direction === "out";
  const now = ctx.now ?? Date.now();
  const transaction: Transaction = {
    id: ctx.id,
    type: "transfer",
    amount,
    accountId: out ? account.id : counterparty.id,
    toAccountId: out ? counterparty.id : account.id,
    date: draft.date,
    note,
    createdAt: now,
    updatedAt: now,
  };
  if (draft.time) transaction.time = draft.time;
  return { transaction };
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
