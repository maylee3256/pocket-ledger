/**
 * 月收支總覽（R01）的規則：本月收入、支出、結餘與日均支出。
 * 收支加總跟首頁（L01 buildMonthlyLedger）用同一個 sumIncomeExpenseInBase，
 * 報表與明細的數字才會一致；外幣用交易上的 baseAmount 換算主幣別（T13），缺匯率的不計入並回報筆數。
 */
import dayjs from "dayjs";
import type { Account, CurrencyCode, ISODate, Transaction } from "../interface/ledger";
import { sumIncomeExpenseInBase } from "./currency";
import { monthOf, type MonthKey } from "./dailyGroups";
import type { IncomeExpenseSummary } from "./transactions";

/** 月份與今天的關係：決定日均支出要除以幾天 */
export type MonthProgress = "past" | "current" | "future";

export function monthProgress(month: MonthKey, today: ISODate): MonthProgress {
  const current = monthOf(today);
  if (month === current) return "current";
  // YYYY-MM 字串比較就是時間先後
  return month < current ? "past" : "future";
}

/**
 * 日均支出的分母天數：
 * - 過去的月份：整月天數（28–31）。
 * - 本月（進行中）：1 日到今天的天數，含今天；例如 12 月 12 日 → 12 天。
 *   用整月天數的話月初的日均會被嚴重低估。
 * - 未來的月份：0（還沒開始，沒有日均可言）。
 */
export function dailyAverageDays(month: MonthKey, today: ISODate): number {
  switch (monthProgress(month, today)) {
    case "past":
      return dayjs(`${month}-01`).daysInMonth();
    case "current":
      return dayjs(today).date();
    case "future":
      return 0;
  }
}

export interface MonthlyOverview {
  month: MonthKey;
  /** 主幣別的收入、支出、結餘；轉帳不計入 */
  summary: IncomeExpenseSummary;
  /** 日均支出（整數最小單位，四捨五入）；未來月份沒有天數 → null */
  dailyExpense: number | null;
  /** 日均的分母天數，畫面上註明「以 N 天計」 */
  days: number;
  progress: MonthProgress;
  /** 本月全部交易筆數（含轉帳） */
  count: number;
  /** 外幣收支缺匯率而沒計入的筆數（T13），畫面要標示 */
  missingRateCount: number;
}

/**
 * 月總覽。transactions 應是該月的交易（listTransactions(monthRange(month)) 的結果）。
 * today 由呼叫端傳入（todayISO()），測試才能固定日期。
 */
export function buildMonthlyOverview(
  month: MonthKey,
  transactions: readonly Transaction[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  mainCurrency: CurrencyCode,
  today: ISODate,
): MonthlyOverview {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const { summary, missingRateCount } = sumIncomeExpenseInBase(transactions, byId, mainCurrency);
  const days = dailyAverageDays(month, today);
  return {
    month,
    summary,
    dailyExpense: days > 0 ? Math.round(summary.expense / days) : null,
    days,
    progress: monthProgress(month, today),
    count: transactions.length,
    missingRateCount,
  };
}
