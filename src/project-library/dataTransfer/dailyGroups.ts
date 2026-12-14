/**
 * 每月明細（L01）的規則：月份期間、依日期分組、當日小計與本月收支。
 * 畫面只負責排版，數字全部在這裡算，才能用單元測試鎖住「月份切換正確；轉帳不計入收支」。
 */
import dayjs from "dayjs";
import type {
  Account,
  Category,
  CurrencyCode,
  ID,
  ISODate,
  Project,
  Transaction,
} from "../interface/ledger";
import { isAdjustmentAccount, isDebtAccount } from "./accounts";
import { transferInAmount } from "./balance";
import { sumIncomeExpenseInBase } from "./currency";
import { installmentLabel } from "./installments";
import { sumIncomeExpense, type IncomeExpenseSummary } from "./transactions";

/** YYYY-MM */
export type MonthKey = string;

export function isValidMonthKey(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  return dayjs(`${value}-01`).format("YYYY-MM") === value;
}

/** 月份 → 含頭含尾的期間，直接給 listTransactions({ from, to }) */
export function monthRange(month: MonthKey): { from: ISODate; to: ISODate } {
  const start = dayjs(`${month}-01`);
  return { from: start.format("YYYY-MM-DD"), to: start.endOf("month").format("YYYY-MM-DD") };
}

/** 月份加減；12 月 +1 → 隔年 1 月，1 月 −1 → 前一年 12 月 */
export function addMonths(month: MonthKey, delta: number): MonthKey {
  return dayjs(`${month}-01`).add(delta, "month").format("YYYY-MM");
}

export function monthOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;

/** 分組標題的日期，例如「12月5日 週六」；跨年檢視時 showYear 加上年份 */
export function formatDayHeading(date: ISODate, options: { showYear?: boolean } = {}): string {
  const d = dayjs(date);
  const prefix = options.showYear ? `${d.year()}年` : "";
  return `${prefix}${d.month() + 1}月${d.date()}日 週${WEEKDAYS[d.day()]}`;
}

/** 月份標題，例如「2026年12月」 */
export function formatMonthHeading(month: MonthKey): string {
  const d = dayjs(`${month}-01`);
  return `${d.year()}年${d.month() + 1}月`;
}

export interface DailyGroup {
  date: ISODate;
  /** 沿用輸入順序（listTransactions 已排好：同日新的在前） */
  transactions: Transaction[];
  /** 當日收支；轉帳與 countsTowardTotals 排除的交易不計入 */
  subtotal: IncomeExpenseSummary;
}

/**
 * 依日期分組。輸入須已依日期遞減排序（listTransactions 的結果），
 * 這裡只做一次線性掃描，不重新排序，幾百筆也不會卡。
 * 若輸入不是排序好的，同一天會被分成兩組；為了穩定，遇到看過的日期仍併入原本那組。
 * summarize 決定小計怎麼加（預設直接加 amount，只適用同一幣別；多幣別用 buildMonthlyLedger 的換算版）。
 */
export function groupTransactionsByDay(
  transactions: readonly Transaction[],
  countsTowardTotals: (tx: Transaction) => boolean = () => true,
  summarize: (txs: readonly Transaction[]) => IncomeExpenseSummary = sumIncomeExpense,
): DailyGroup[] {
  const groups: DailyGroup[] = [];
  const byDate = new Map<ISODate, { group: DailyGroup; counted: Transaction[] }>();
  for (const tx of transactions) {
    let entry = byDate.get(tx.date);
    if (!entry) {
      entry = {
        group: { date: tx.date, transactions: [], subtotal: { income: 0, expense: 0, net: 0 } },
        counted: [],
      };
      byDate.set(tx.date, entry);
      groups.push(entry.group);
    }
    entry.group.transactions.push(tx);
    if (countsTowardTotals(tx)) entry.counted.push(tx);
  }
  for (const { group, counted } of byDate.values()) group.subtotal = summarize(counted);
  return groups;
}

export interface MonthlyLedger {
  groups: DailyGroup[];
  /** 本月收入、支出、結餘，換算成主幣別（T13）；轉帳不計入 */
  summary: IncomeExpenseSummary;
  /** 本月全部交易筆數（含轉帳、外幣） */
  count: number;
  /**
   * 外幣收支但缺匯率（T13 之前記的、沒有 baseAmount）或帳戶找不到而沒計入的筆數：
   * 列表照常顯示，但不加進小計與月總計，畫面提示「N 筆缺匯率未計入」
   */
  missingRateCount: number;
}

/**
 * 本月明細：分組 + 小計 + 月總計，全部換算成主幣別（currency.ts 的 sumIncomeExpenseInBase）：
 * 主幣別帳戶用 amount，外幣帳戶用交易上存的 baseAmount；缺匯率或帳戶找不到的不計入，避免用錯幣別。
 */
export function buildMonthlyLedger(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  mainCurrency: CurrencyCode,
): MonthlyLedger {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const summarize = (txs: readonly Transaction[]) =>
    sumIncomeExpenseInBase(txs, byId, mainCurrency).summary;
  const groups = groupTransactionsByDay(transactions, undefined, summarize);
  const total = sumIncomeExpenseInBase(transactions, byId, mainCurrency);
  return {
    groups,
    summary: total.summary,
    count: transactions.length,
    missingRateCount: total.missingRateCount,
  };
}

export interface TransactionDisplay {
  /** 主標題：分類名稱；轉帳為「轉帳」 */
  title: string;
  /** 分類完整路徑，例如「餐飲 › 早餐」；給 aria-label 與長按提示用 */
  fullTitle: string;
  /** 分類圖示名稱；子分類沒設圖示時用主分類的 */
  icon?: string;
  /** 帳戶說明：一般交易為帳戶名稱，轉帳為「A → B」 */
  accountLabel: string;
  /** 金額的幣別（轉出帳戶） */
  currency?: CurrencyCode;
  /**
   * T13 列表上金額下方的小字：外幣收支是換算後的主幣別金額（approx）；跨幣別轉帳是轉入金額。
   * 主幣別交易、同幣別轉帳、缺匯率的舊外幣交易沒有。
   */
  secondary?: { amount: number; currency: CurrencyCode; approx: boolean };
  /** T13：外幣收支缺匯率（T13 之前的舊資料），不計入加總；列表標示讓使用者知道要補 */
  missingRate?: boolean;
  /** 專案說明 */
  projectLabel?: string;
}

const UNKNOWN_ACCOUNT = "（帳戶已刪除）";
const UNKNOWN_CATEGORY = "未分類";

/**
 * 列表每一筆要顯示的文字。accounts、categories 先轉成 Map 再傳進來，
 * 一個月幾百筆時每筆查找都是 O(1)。
 * 子分類只顯示子分類名稱（手機寬度有限），完整路徑放在 fullTitle。
 */
export function describeTransaction(
  tx: Transaction,
  accountsById: ReadonlyMap<ID, Account>,
  categoriesById: ReadonlyMap<ID, Category>,
  projectsById: ReadonlyMap<ID, Project>,
  /** 主幣別；給了才會算外幣收支的 secondary（換算金額） */
  primaryCurrency?: CurrencyCode,
): TransactionDisplay {
  const account = accountsById.get(tx.accountId);
  const project = tx.projectId ? projectsById?.get(tx.projectId) : undefined;
  const accountName = account?.name ?? UNKNOWN_ACCOUNT;
  if (tx.type === "transfer") {
    const to = tx.toAccountId ? accountsById.get(tx.toAccountId) : undefined;
    // X03：跟往來對象之間的轉帳是借還款，標題改成「應收應付」，列表上才不會跟一般轉帳混在一起；
    // D04 跟餘額調整帳戶之間的轉帳同理標成「餘額調整」
    const either = (test: (a: Account) => boolean) =>
      (account !== undefined && test(account)) || (to !== undefined && test(to));
    const title = either(isDebtAccount)
      ? "應收應付"
      : either(isAdjustmentAccount)
        ? "餘額調整"
        : "轉帳";
    return {
      title,
      fullTitle: title,
      icon: undefined,
      accountLabel: `${accountName} → ${to?.name ?? UNKNOWN_ACCOUNT}`,
      currency: account?.currency,
      secondary:
        to && tx.toAmount !== undefined && to.currency !== account?.currency
          ? { amount: transferInAmount(tx), currency: to.currency, approx: false }
          : undefined,
      projectLabel: project?.name ?? undefined,
    };
  }
  const category = tx.categoryId ? categoriesById.get(tx.categoryId) : undefined;
  const parent = category?.parentId ? categoriesById.get(category.parentId) : undefined;
  const title = category?.name ?? UNKNOWN_CATEGORY;
  const isForeign = !!account && !!primaryCurrency && account.currency !== primaryCurrency;
  return {
    title,
    fullTitle: parent ? `${parent.name} › ${title}` : title,
    icon: category?.icon ?? parent?.icon,
    // X02：分期的每一期在帳戶後面標「分期 2/6」，列表上才看得出是哪一期
    // X07：銷帳差額標「銷帳差額」，看得出是哪來的收支
    accountLabel: tx.installment
      ? `${accountName}・${installmentLabel(tx)}`
      : tx.settlementForTransferId
        ? `${accountName}・銷帳差額`
        : accountName,
    currency: account?.currency,
    secondary:
      isForeign && primaryCurrency && tx.baseAmount !== undefined
        ? { amount: tx.baseAmount, currency: primaryCurrency, approx: true }
        : undefined,
    missingRate: isForeign && tx.baseAmount === undefined,
    projectLabel: project?.name ?? undefined,
  };
}
