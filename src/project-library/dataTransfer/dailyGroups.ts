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
  Transaction,
} from "../interface/ledger";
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
 */
export function groupTransactionsByDay(
  transactions: readonly Transaction[],
  countsTowardTotals: (tx: Transaction) => boolean = () => true,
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
  for (const { group, counted } of byDate.values()) group.subtotal = sumIncomeExpense(counted);
  return groups;
}

export interface MonthlyLedger {
  groups: DailyGroup[];
  /** 本月收入、支出、結餘（只含主幣別帳戶；轉帳不計入） */
  summary: IncomeExpenseSummary;
  /** 本月全部交易筆數（含轉帳、外幣） */
  count: number;
  /** 非主幣別帳戶的交易筆數：列表照常顯示，但不加進小計與月總計（T13 之前不換算） */
  excludedForeignCount: number;
}

/**
 * 本月明細：分組 + 小計 + 月總計。
 * 幣別規則沿用 T01 首頁：只有轉出帳戶是主幣別的交易計入加總，不同幣別直接相加沒有意義；
 * 帳戶找不到（例如舊備份）時也不計入，避免用錯幣別。T13 之後改成換算主幣別。
 */
export function buildMonthlyLedger(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  mainCurrency: CurrencyCode,
): MonthlyLedger {
  const mainIds = new Set(accounts.filter((a) => a.currency === mainCurrency).map((a) => a.id));
  const counts = (tx: Transaction) => mainIds.has(tx.accountId);
  const groups = groupTransactionsByDay(transactions, counts);
  const counted = transactions.filter(counts);
  return {
    groups,
    summary: sumIncomeExpense(counted),
    count: transactions.length,
    excludedForeignCount: transactions.length - counted.length,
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
): TransactionDisplay {
  const account = accountsById.get(tx.accountId);
  const accountName = account?.name ?? UNKNOWN_ACCOUNT;
  if (tx.type === "transfer") {
    const to = tx.toAccountId ? accountsById.get(tx.toAccountId) : undefined;
    return {
      title: "轉帳",
      fullTitle: "轉帳",
      icon: undefined,
      accountLabel: `${accountName} → ${to?.name ?? UNKNOWN_ACCOUNT}`,
      currency: account?.currency,
    };
  }
  const category = tx.categoryId ? categoriesById.get(tx.categoryId) : undefined;
  const parent = category?.parentId ? categoriesById.get(category.parentId) : undefined;
  const title = category?.name ?? UNKNOWN_CATEGORY;
  return {
    title,
    fullTitle: parent ? `${parent.name} › ${title}` : title,
    icon: category?.icon ?? parent?.icon,
    accountLabel: accountName,
    currency: account?.currency,
  };
}
