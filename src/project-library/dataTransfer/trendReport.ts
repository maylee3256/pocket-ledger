/**
 * 收支趨勢（R03）的規則：以某月為終點，往前共 N 個月（6 或 12）的每月收入、支出、結餘。
 *
 * - 每個月的加總跟 R01 月收支總覽用同一個 sumIncomeExpenseInBase，所以趨勢圖上任一月的數字
 *   = 切到那個月時 R01 顯示的數字（轉帳不計入、外幣用 baseAmount、缺匯率不計入並回報筆數）。
 * - 沒有交易的月份也要出現，數字是 0，圖上才看得出「那個月沒花錢」而不是被跳過。
 * - 月份用 YYYY-MM 字串與 addMonths 推算，跨年（例如 2026-03 往前 6 個月到 2025-10）不必特別處理。
 */
import type { Account, CurrencyCode, ISODate, Transaction } from "../interface/ledger";
import { sumIncomeExpenseInBase } from "./currency";
import { addMonths, monthOf, monthRange, type MonthKey } from "./dailyGroups";
import type { IncomeExpenseSummary } from "./transactions";

/** 畫面提供的月數選項 */
export const TREND_MONTH_OPTIONS = [6, 12] as const;
export type TrendMonthCount = (typeof TREND_MONTH_OPTIONS)[number];

/** 終點月往前共 count 個月，由舊到新；count 小於 1 視為 1 */
export function trendMonths(endMonth: MonthKey, count: number): MonthKey[] {
  const n = Math.max(1, Math.floor(count));
  return Array.from({ length: n }, (_, i) => addMonths(endMonth, i - (n - 1)));
}

/** 趨勢要查的交易期間（含頭含尾），直接給 listTransactions({ from, to }) */
export function trendRange(endMonth: MonthKey, count: number): { from: ISODate; to: ISODate } {
  const months = trendMonths(endMonth, count);
  return { from: monthRange(months[0]).from, to: monthRange(endMonth).to };
}

export interface TrendPoint extends IncomeExpenseSummary {
  month: MonthKey;
  /** 該月外幣收支缺匯率而沒計入的筆數 */
  missingRateCount: number;
}

export interface MonthlyTrend {
  /** 由舊到新，長度固定等於 count */
  points: TrendPoint[];
  /** 整段期間的合計（各月加總） */
  total: IncomeExpenseSummary;
  /** 整段期間缺匯率沒計入的筆數 */
  missingRateCount: number;
}

/**
 * transactions 可以是 trendRange 的查詢結果；範圍外的交易會被忽略，多給也不會算錯。
 */
export function buildMonthlyTrend(
  endMonth: MonthKey,
  count: number,
  transactions: readonly Transaction[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  mainCurrency: CurrencyCode,
): MonthlyTrend {
  const months = trendMonths(endMonth, count);
  const byMonth = new Map<MonthKey, Transaction[]>(months.map((m) => [m, []]));
  for (const tx of transactions) byMonth.get(monthOf(tx.date))?.push(tx);

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const points = months.map((month): TrendPoint => {
    const { summary, missingRateCount } = sumIncomeExpenseInBase(
      byMonth.get(month) ?? [],
      accountById,
      mainCurrency,
    );
    return { month, ...summary, missingRateCount };
  });

  const income = points.reduce((s, p) => s + p.income, 0);
  const expense = points.reduce((s, p) => s + p.expense, 0);
  return {
    points,
    total: { income, expense, net: income - expense },
    missingRateCount: points.reduce((s, p) => s + p.missingRateCount, 0),
  };
}

/** 圖表 x 軸的月份標籤：1 月與第一個月帶年份（「2026/1」），其餘只寫月（「2月」），跨年才看得懂 */
export function trendMonthLabel(month: MonthKey, index: number): string {
  const [year, mm] = month.split("-");
  const m = Number(mm);
  return index === 0 || m === 1 ? `${year}/${m}` : `${m}月`;
}
