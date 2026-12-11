/**
 * 帳戶管理的純函式：類型名稱、可選帳戶、排序重新編號、表單草稿轉換。
 * 畫面只負責呼叫與存檔，規則集中在這裡才能測試，記帳表單（T01）也能直接共用。
 */
import type { Account, AccountType, CurrencyCode, ID } from "../interface/ledger";
import { minorDigits, parseAmount } from "./money";
import { compareBySortOrder } from "./transactionQuery";

/** 類型的顯示順序與繁中名稱 */
export const ACCOUNT_TYPE_OPTIONS: readonly { value: AccountType; label: string }[] = [
  { value: "cash", label: "現金" },
  { value: "bank", label: "銀行" },
  { value: "credit", label: "信用卡" },
  { value: "e-wallet", label: "電子支付" },
  { value: "investment", label: "投資" },
  { value: "other", label: "其他" },
];

export function accountTypeLabel(type: AccountType): string {
  return ACCOUNT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;
}

/** 帳戶可選的幣別；第一個是預設值 */
export const ACCOUNT_CURRENCY_OPTIONS: readonly CurrencyCode[] = [
  "TWD",
  "USD",
  "JPY",
  "EUR",
  "CNY",
  "HKD",
];

/**
 * 記帳時可選的帳戶：排除已封存，依 sortOrder 排序（同值依 id，順序才穩定）。
 * 編輯舊交易時若原帳戶已封存，呼叫端可用 keepId 讓它仍出現在選單，避免表單選不回原值。
 */
export function selectableAccounts(accounts: readonly Account[], keepId?: ID): Account[] {
  return accounts.filter((a) => !a.archived || a.id === keepId).sort(compareBySortOrder);
}

/** 帳戶頁用：分成使用中與已封存兩組，各自依 sortOrder 排序 */
export function groupAccounts(accounts: readonly Account[]): {
  active: Account[];
  archived: Account[];
} {
  const sorted = [...accounts].sort(compareBySortOrder);
  return {
    active: sorted.filter((a) => !a.archived),
    archived: sorted.filter((a) => a.archived),
  };
}

/** 新帳戶排在最後 */
export function nextSortOrder(accounts: readonly Pick<Account, "sortOrder">[]): number {
  return accounts.reduce((max, a) => Math.max(max, a.sortOrder + 1), 0);
}

/**
 * 重新編號：使用中在前、已封存在後，各自保持原順序，sortOrder 依序為 0、1、2…。
 * 舊資料或匯入資料的 sortOrder 可能重複或跳號，先整理成連續值，上移／下移才不會遇到「交換了卻沒變」。
 */
export function renumberAccounts(accounts: readonly Account[]): Account[] {
  const { active, archived } = groupAccounts(accounts);
  return [...active, ...archived].map((a, index) => ({ ...a, sortOrder: index }));
}

/**
 * 在同一組（使用中或已封存）內把帳戶上移或下移一格，回傳重新編號後的完整清單。
 * 已在頂端／底端或找不到 id 時，回傳的仍是重新編號的清單（順序不變）。
 */
export function moveAccount(
  accounts: readonly Account[],
  id: ID,
  direction: "up" | "down",
): Account[] {
  const { active, archived } = groupAccounts(accounts);
  const group = active.some((a) => a.id === id) ? active : archived;
  const index = group.findIndex((a) => a.id === id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index !== -1 && target >= 0 && target < group.length) {
    [group[index], group[target]] = [group[target], group[index]];
  }
  return [...active, ...archived].map((a, i) => ({ ...a, sortOrder: i }));
}

/** 只挑出 sortOrder 有變的帳戶，存檔時不必整批重寫 */
export function changedSortOrders(
  before: readonly Account[],
  after: readonly Account[],
): Account[] {
  const previous = new Map(before.map((a) => [a.id, a.sortOrder]));
  return after.filter((a) => previous.get(a.id) !== a.sortOrder);
}

/**
 * 初始餘額輸入 → 整數最小單位。可帶負號（信用卡帶著欠款開始記），空字串視為 0；無效回 null。
 */
export function parseInitialBalance(input: string, currency: CurrencyCode): number | null {
  const trimmed = input.replace(/\s/g, "");
  if (trimmed === "" || trimmed === "-") return trimmed === "" ? 0 : null;
  const negative = trimmed.startsWith("-");
  const amount = parseAmount(negative ? trimmed.slice(1) : trimmed, currency);
  if (amount === null || !Number.isSafeInteger(amount)) return null;
  // 避免產生 -0
  return negative && amount !== 0 ? -amount : amount;
}

/** 整數最小單位 → 表單可編輯的字串（不含千分位與幣號），例如 -1250 USD → "-12.50" */
export function initialBalanceInput(amount: number, currency: CurrencyCode): string {
  if (amount === 0) return "";
  const digits = minorDigits(currency);
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (digits === 0) return `${sign}${abs}`;
  const unit = 10 ** digits;
  const frac = String(abs % unit).padStart(digits, "0");
  return `${sign}${Math.floor(abs / unit)}.${frac}`;
}

/** 每月第幾天：空字串為未設定（undefined），1–31 以外或非整數回 null */
export function parseMonthDay(input: string): number | undefined | null {
  const trimmed = input.trim();
  if (trimmed === "") return undefined;
  if (!/^\d+$/.test(trimmed)) return null;
  const day = Number(trimmed);
  return day >= 1 && day <= 31 ? day : null;
}

/** 帳戶表單的草稿；輸入框的值都是字串，存檔前才轉換 */
export interface AccountDraft {
  name: string;
  type: AccountType;
  currency: CurrencyCode;
  initialBalance: string;
  statementDay: string;
  dueDay: string;
}

export type AccountDraftErrors = Partial<
  Record<"name" | "initialBalance" | "statementDay" | "dueDay", string>
>;

export function draftFromAccount(account?: Account): AccountDraft {
  if (!account) {
    return {
      name: "",
      type: "cash",
      currency: ACCOUNT_CURRENCY_OPTIONS[0],
      initialBalance: "",
      statementDay: "",
      dueDay: "",
    };
  }
  return {
    name: account.name,
    type: account.type,
    currency: account.currency,
    initialBalance: initialBalanceInput(account.initialBalance, account.currency),
    statementDay: account.statementDay?.toString() ?? "",
    dueDay: account.dueDay?.toString() ?? "",
  };
}

/**
 * 草稿 → 帳戶。新增時 base 給 id 與 sortOrder；修改時給原帳戶，保留封存狀態與排序。
 * 原帳戶的其他欄位（之後功能加的可選欄位）原樣保留，修改時才不會被洗掉。
 * 只有信用卡保留結帳日／繳款日，改成其他類型時清掉，避免留下用不到的欄位。
 */
export function accountFromDraft(
  draft: AccountDraft,
  base: Pick<Account, "id" | "sortOrder"> & Partial<Account>,
): { account: Account; errors?: undefined } | { account?: undefined; errors: AccountDraftErrors } {
  const errors: AccountDraftErrors = {};
  const name = draft.name.trim();
  if (name === "") errors.name = "請輸入名稱";

  const initialBalance = parseInitialBalance(draft.initialBalance, draft.currency);
  if (initialBalance === null) {
    errors.initialBalance =
      minorDigits(draft.currency) === 0
        ? "請輸入整數金額，可加負號"
        : `請輸入金額，最多 ${minorDigits(draft.currency)} 位小數，可加負號`;
  }

  const isCredit = draft.type === "credit";
  const statementDay = isCredit ? parseMonthDay(draft.statementDay) : undefined;
  const dueDay = isCredit ? parseMonthDay(draft.dueDay) : undefined;
  if (statementDay === null) errors.statementDay = "請輸入 1–31";
  if (dueDay === null) errors.dueDay = "請輸入 1–31";

  if (Object.keys(errors).length > 0 || initialBalance === null) return { errors };

  const account: Account = {
    ...base,
    name,
    type: draft.type,
    currency: draft.currency,
    initialBalance,
    archived: base.archived ?? false,
  };
  delete account.statementDay;
  delete account.dueDay;
  if (statementDay !== undefined && statementDay !== null) account.statementDay = statementDay;
  if (dueDay !== undefined && dueDay !== null) account.dueDay = dueDay;
  return { account };
}
