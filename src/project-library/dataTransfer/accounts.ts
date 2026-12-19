/**
 * 帳戶管理的純函式：類型名稱、可選帳戶、群組（A02）、排序重新編號、表單草稿轉換。
 * 畫面只負責呼叫與存檔，規則集中在這裡才能測試，記帳表單（T01）也能直接共用。
 */
import type { Account, AccountType, CurrencyCode, ID, ISODate } from "../interface/ledger";
import dayjs from "dayjs";
import { accountRateOn, normalizeRateInput, recordAccountRate, RATE_INPUT_HINT } from "./currency";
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
  if (type === "debt") return DEBT_ACCOUNT_TYPE_LABEL;
  if (type === "adjustment") return ADJUSTMENT_ACCOUNT_TYPE_LABEL;
  return ACCOUNT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;
}

/** X03 往來對象的類型名稱；不在 ACCOUNT_TYPE_OPTIONS（帳戶表單不能把一般帳戶改成對象） */
export const DEBT_ACCOUNT_TYPE_LABEL = "應收應付對象";

/**
 * X03 應收應付的往來對象（type "debt"，見 interface/ledger.ts）。
 * 不出現在帳戶頁列表、記帳與批次改帳戶的選單；只在 /debts 管理。
 */
export function isDebtAccount(account: Pick<Account, "type">): boolean {
  return account.type === "debt";
}

/** D04 餘額調整帳戶的類型名稱；同樣不在 ACCOUNT_TYPE_OPTIONS */
export const ADJUSTMENT_ACCOUNT_TYPE_LABEL = "餘額調整";

/**
 * D04 匯入的餘額調整帳戶（type "adjustment"，見 interface/ledger.ts）：只是對沖用，
 * 不出現在帳戶頁、記帳與批次改帳戶選單、往來對象頁，也不計入淨資產。
 */
export function isAdjustmentAccount(account: Pick<Account, "type">): boolean {
  return account.type === "adjustment";
}

/** 一般帳戶：不是往來對象、也不是餘額調整帳戶。帳戶頁與各種選單只列這種 */
export function isRegularAccount(account: Pick<Account, "type">): boolean {
  return !isDebtAccount(account) && !isAdjustmentAccount(account);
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
 * 記帳時可選的帳戶：排除已封存、X03 往來對象與 D04 餘額調整帳戶，依 sortOrder 排序（同值依 id，順序才穩定）。
 * 編輯舊交易時若原帳戶已封存（或是往來對象），呼叫端可用 keepId 讓它仍出現在選單，避免表單選不回原值。
 */
export function selectableAccounts(accounts: readonly Account[], keepId?: ID): Account[] {
  return accounts
    .filter((a) => (!a.archived && isRegularAccount(a)) || a.id === keepId)
    .sort(compareBySortOrder);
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

/** 群組名稱最長字數；手機寬度的群組標題還要放小計 */
export const ACCOUNT_GROUP_NAME_MAX_LENGTH = 20;

/** 「未分組」的群組 key；有名稱的群組 key 就是名稱本身（名稱去空白後不會是空字串） */
export const UNGROUPED_KEY = "";

/**
 * 群組名稱正規化：去頭尾空白、連續空白縮成一個；空字串視為未分組（undefined）。
 * 「日常」與「 日常 」才會是同一組。大小寫不合併，名稱照使用者輸入顯示。
 */
export function normalizeGroupName(input: string | undefined): string | undefined {
  const name = input?.trim().replace(/\s+/g, " ");
  return name ? name : undefined;
}

export function accountGroupKey(account: Pick<Account, "group">): string {
  return normalizeGroupName(account.group) ?? UNGROUPED_KEY;
}

export interface AccountGroup {
  /** UNGROUPED_KEY 或群組名稱；收合狀態依這個 key 記在 localStorage */
  key: string;
  /** 群組名稱；未分組時為 undefined */
  name?: string;
  accounts: Account[];
}

/**
 * 帳戶頁的群組（A02），只處理使用中的帳戶；已封存帳戶另成一區、不分組。
 * 群組順序：依組內帳戶最小的 sortOrder（也就是排序後第一次出現的位置）；「未分組」也照這個規則，
 * 不固定放最前或最後。這樣不必另存群組順序：調整群組順序（moveAccountGroup）就是把整組帳戶的
 * sortOrder 搬到另一組前後，記帳選單（selectableAccounts）的帳戶順序也會跟帳戶頁一致。
 * 組內依 sortOrder 排序。
 */
export function groupActiveAccounts(accounts: readonly Account[]): AccountGroup[] {
  const groups = new Map<string, AccountGroup>();
  for (const account of groupAccounts(accounts).active) {
    const key = accountGroupKey(account);
    let group = groups.get(key);
    if (!group) {
      group = { key, name: normalizeGroupName(account.group), accounts: [] };
      groups.set(key, group);
    }
    group.accounts.push(account);
  }
  return [...groups.values()];
}

/** 是否有任何帳戶（含已封存）設了群組；都沒有時帳戶頁維持單一列表，不顯示「未分組」標題 */
export function hasAccountGroups(accounts: readonly Pick<Account, "group">[]): boolean {
  return accounts.some((a) => normalizeGroupName(a.group) !== undefined);
}

/**
 * 表單可選的既有群組名稱：依帳戶頁的群組順序，再接只剩封存帳戶在用的群組（依 sortOrder）。
 */
export function accountGroupNames(accounts: readonly Account[]): string[] {
  const names = new Set<string>();
  const { active, archived } = groupAccounts(accounts);
  for (const group of groupActiveAccounts(active)) if (group.name) names.add(group.name);
  for (const account of archived) {
    const name = normalizeGroupName(account.group);
    if (name) names.add(name);
  }
  return [...names];
}

/** 帳戶頁的顯示順序：使用中依群組排好，再接已封存 */
function displayOrder(accounts: readonly Account[]): { groups: Account[][]; archived: Account[] } {
  return {
    groups: groupActiveAccounts(accounts).map((g) => [...g.accounts]),
    archived: groupAccounts(accounts).archived,
  };
}

function numbered(groups: Account[][], archived: Account[]): Account[] {
  return [...groups.flat(), ...archived].map((a, index) => ({ ...a, sortOrder: index }));
}

/** 新帳戶排在最後 */
export function nextSortOrder(accounts: readonly Pick<Account, "sortOrder">[]): number {
  return accounts.reduce((max, a) => Math.max(max, a.sortOrder + 1), 0);
}

/**
 * 重新編號：使用中依群組順序在前、已封存在後，各自保持原順序，sortOrder 依序為 0、1、2…。
 * 舊資料或匯入資料的 sortOrder 可能重複或跳號，先整理成連續值，上移／下移才不會遇到「交換了卻沒變」；
 * 同一群組的帳戶也會排成連續的一段。
 */
export function renumberAccounts(accounts: readonly Account[]): Account[] {
  const { groups, archived } = displayOrder(accounts);
  return numbered(groups, archived);
}

/**
 * 在同一組內把帳戶上移或下移一格，回傳重新編號後的完整清單。
 * 「同一組」是使用中帳戶的同一個群組（A02）；已封存帳戶不分群組，整區算一組。
 * 已在組內頂端／底端或找不到 id 時，回傳的仍是重新編號的清單（順序不變）。
 */
export function moveAccount(
  accounts: readonly Account[],
  id: ID,
  direction: "up" | "down",
): Account[] {
  const { groups, archived } = displayOrder(accounts);
  const list = groups.find((g) => g.some((a) => a.id === id)) ?? archived;
  const index = list.findIndex((a) => a.id === id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index !== -1 && target >= 0 && target < list.length) {
    [list[index], list[target]] = [list[target], list[index]];
  }
  return numbered(groups, archived);
}

/**
 * 拖曳排序：在同一組內把帳戶移到第 toIndex 個位置（組內索引，超出範圍會夾在頭尾），回傳重新編號後的完整清單。
 * 「同一組」的定義與 moveAccount 相同；找不到 id 時只重新編號。
 */
export function moveAccountTo(accounts: readonly Account[], id: ID, toIndex: number): Account[] {
  const { groups, archived } = displayOrder(accounts);
  const list = groups.find((g) => g.some((a) => a.id === id)) ?? archived;
  const index = list.findIndex((a) => a.id === id);
  if (index !== -1) {
    const [item] = list.splice(index, 1);
    list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, item);
  }
  return numbered(groups, archived);
}

/** 把整個群組（依 key，未分組為 UNGROUPED_KEY）跟前／後一組交換位置，回傳重新編號後的完整清單 */
export function moveAccountGroup(
  accounts: readonly Account[],
  key: string,
  direction: "up" | "down",
): Account[] {
  const { groups, archived } = displayOrder(accounts);
  const index = groups.findIndex((g) => accountGroupKey(g[0]) === key);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index !== -1 && target >= 0 && target < groups.length) {
    [groups[index], groups[target]] = [groups[target], groups[index]];
  }
  return numbered(groups, archived);
}

/** 拖曳排序：把整個群組移到第 toIndex 組（超出範圍夾在頭尾），回傳重新編號後的完整清單；找不到 key 時只重新編號 */
export function moveAccountGroupTo(
  accounts: readonly Account[],
  key: string,
  toIndex: number,
): Account[] {
  const { groups, archived } = displayOrder(accounts);
  const index = groups.findIndex((g) => accountGroupKey(g[0]) === key);
  if (index !== -1) {
    const [group] = groups.splice(index, 1);
    groups.splice(Math.max(0, Math.min(toIndex, groups.length)), 0, group);
  }
  return numbered(groups, archived);
}

/**
 * 存一個帳戶（新增、修改、封存切換）後的完整清單與要寫入的帳戶。
 * - 新增、換群組、封存／取消封存：放到目標那一組的最後面，不會插進別的帳戶中間，
 *   也不會因為帶著較小的 sortOrder 讓整個群組跳到最前面。
 * - 其他修改：位置不變。
 * 最後整份重新編號，回傳的 toSave 包含這個帳戶與 sortOrder 有變的其他帳戶。
 */
export function placeSavedAccount(
  accounts: readonly Account[],
  saved: Account,
): { accounts: Account[]; toSave: Account[] } {
  const previous = accounts.find((a) => a.id === saved.id);
  const moved =
    !previous ||
    previous.archived !== saved.archived ||
    accountGroupKey(previous) !== accountGroupKey(saved);
  const others = accounts.filter((a) => a.id !== saved.id);
  const placed = moved ? { ...saved, sortOrder: nextSortOrder(others) } : saved;
  const next = renumberAccounts([...others, placed]);
  const before = new Map(accounts.map((a) => [a.id, a.sortOrder]));
  const toSave = next.filter((a) => a.id === saved.id || before.get(a.id) !== a.sortOrder);
  return { accounts: next, toSave };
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
  /** 信用卡額度；空字串為未設定 */
  creditLimit?: string;
  /** 信用卡自動扣繳的扣款帳戶 id；空字串或沒有值為不自動扣繳 */
  autopayFromAccountId?: string;
  /** A02 群組名稱；空字串為未分組 */
  group: string;
  /**
   * T13 估值匯率（1 單位帳戶幣別 = ? 主幣別），預設帶最新一筆紀錄；空字串為不新增紀錄。主幣別帳戶忽略。
   * 存檔時跟最新一筆不同才記一筆當天的紀錄（currency.ts 的 recordAccountRate）。
   */
  exchangeRate?: string;
  /** 不納入淨資產；沒有值代表納入 */
  excludeFromNetWorth?: boolean;
}

export type AccountDraftErrors = Partial<
  Record<
    | "name"
    | "initialBalance"
    | "statementDay"
    | "dueDay"
    | "creditLimit"
    | "autopay"
    | "group"
    | "exchangeRate",
    string
  >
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
      group: "",
    };
  }
  const latestRate = accountRateOn(account)?.rate;
  return {
    name: account.name,
    type: account.type,
    currency: account.currency,
    initialBalance: initialBalanceInput(account.initialBalance, account.currency),
    statementDay: account.statementDay?.toString() ?? "",
    dueDay: account.dueDay?.toString() ?? "",
    ...(account.creditLimit
      ? { creditLimit: initialBalanceInput(account.creditLimit, account.currency) }
      : {}),
    ...(account.autopay ? { autopayFromAccountId: account.autopay.fromAccountId } : {}),
    group: account.group ?? "",
    ...(latestRate ? { exchangeRate: latestRate } : {}),
    ...(account.excludeFromNetWorth ? { excludeFromNetWorth: true } : {}),
  };
}

/**
 * 草稿 → 帳戶。新增時 base 給 id 與 sortOrder；修改時給原帳戶，保留封存狀態與排序。
 * 原帳戶的其他欄位（之後功能加的可選欄位）原樣保留，修改時才不會被洗掉。
 * 只有信用卡保留結帳日／繳款日、額度與自動扣繳，改成其他類型時清掉，避免留下用不到的欄位。
 * T13 估值匯率只有外幣帳戶（幣別 ≠ primaryCurrency）保留，改成主幣別時清掉。
 * R08：匯率是有日期的紀錄。填的值跟最新一筆不同就記一筆 today（同一天覆蓋），見 recordAccountRate；
 * 空白不新增也不刪除既有紀錄（表單不提供刪除，過去月份的走勢才不會變）。
 */
export function accountFromDraft(
  draft: AccountDraft,
  base: Pick<Account, "id" | "sortOrder"> & Partial<Account>,
  primaryCurrency: CurrencyCode = "TWD",
  today: ISODate = dayjs().format("YYYY-MM-DD"),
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
  const rawLimit = isCredit ? (draft.creditLimit ?? "").trim() : "";
  const creditLimit = rawLimit === "" ? undefined : parseInitialBalance(rawLimit, draft.currency);
  if (creditLimit === null || (creditLimit !== undefined && creditLimit < 0)) {
    errors.creditLimit =
      minorDigits(draft.currency) === 0
        ? "請輸入整數金額"
        : `請輸入金額，最多 ${minorDigits(draft.currency)} 位小數`;
  }

  const autopayFrom = isCredit ? (draft.autopayFromAccountId ?? "") : "";
  if (autopayFrom !== "" && (statementDay === undefined || dueDay === undefined)) {
    errors.autopay = "自動扣繳要先填結帳日與繳款日";
  }

  const group = normalizeGroupName(draft.group);
  if (group && group.length > ACCOUNT_GROUP_NAME_MAX_LENGTH) {
    errors.group = `群組名稱最多 ${ACCOUNT_GROUP_NAME_MAX_LENGTH} 個字`;
  }

  const isForeign = draft.currency !== primaryCurrency;
  const rawRate = draft.exchangeRate?.trim() ?? "";
  const exchangeRate = isForeign && rawRate !== "" ? normalizeRateInput(rawRate) : undefined;
  if (exchangeRate === null) errors.exchangeRate = RATE_INPUT_HINT;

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
  delete account.creditLimit;
  delete account.autopay;
  delete account.group;
  delete account.exchangeRate;
  delete account.exchangeRates;
  delete account.excludeFromNetWorth;
  if (draft.excludeFromNetWorth) account.excludeFromNetWorth = true;
  if (group) account.group = group;
  if (isForeign) {
    const rates = exchangeRate ? recordAccountRate(base, exchangeRate, today) : base;
    if (rates.exchangeRate) account.exchangeRate = rates.exchangeRate;
    if (rates.exchangeRates?.length) account.exchangeRates = rates.exchangeRates;
  }
  if (statementDay !== undefined && statementDay !== null) account.statementDay = statementDay;
  if (dueDay !== undefined && dueDay !== null) account.dueDay = dueDay;
  if (creditLimit) account.creditLimit = creditLimit;
  if (autopayFrom !== "") {
    // 原本就開著：只換扣款帳戶，保留開始日期與已處理的期別；新開啟從今天起算
    account.autopay = base.autopay
      ? { ...base.autopay, fromAccountId: autopayFrom }
      : { fromAccountId: autopayFrom, since: today };
  }
  return { account };
}

/**
 * 信用卡剩餘可用額度 = 額度 − 目前欠款（餘額為負代表欠款，所以是 額度 + 餘額）；溢繳時會超過額度。
 * 沒設額度回 undefined。
 */
export function availableCredit(
  account: Pick<Account, "type" | "creditLimit">,
  balance: number,
): number | undefined {
  if (account.type !== "credit" || !account.creditLimit) return undefined;
  return account.creditLimit + balance;
}
