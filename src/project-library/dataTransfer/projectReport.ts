/**
 * 專案報表（R05）的純函式：單一專案依分類的支出、依時間的分布。
 *
 * 跟專案頁總覽（projects.ts 的 summarizeProject）同一套規則，數字才會一致：
 * - 只看 projectId 相符的交易；不看專案起訖日期（期間外記的也算）。
 * - 轉帳不計入。
 * - 外幣換算主幣別（T13）：讀交易上的 baseAmount；缺匯率或帳戶找不到的不計入，另回報筆數。
 * 所以分類加總 = 時間分布加總 = 專案總支出。
 * 分類的歸併（子分類併入主分類、未分類、封存分類照算）直接重用 R02 的 buildCategoryBreakdown。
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
import { buildCategoryBreakdown, type CategoryBreakdown } from "./categoryReport";
import { incomeExpenseEffect } from "./currency";
import { monthOf } from "./dailyGroups";

/** 專案依分類的支出（R02 的分類規則，只取這個專案的交易） */
export function projectCategoryBreakdown(
  projectId: ID,
  transactions: readonly Transaction[],
  categories: readonly Category[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  primaryCurrency: CurrencyCode,
): CategoryBreakdown {
  return buildCategoryBreakdown(
    transactions.filter((t) => t.projectId === projectId),
    categories,
    accounts,
    "expense",
    primaryCurrency,
  );
}

export type TimelineUnit = "day" | "month";

export interface ProjectTimelineBucket {
  /** 日：YYYY-MM-DD；月：YYYY-MM */
  key: string;
  /** 這一格涵蓋的日期（含頭含尾） */
  from: ISODate;
  to: ISODate;
  /** 主幣別支出、收入 */
  expense: number;
  income: number;
}

export interface ProjectTimeline {
  unit: TimelineUnit;
  /** 從第一筆到最後一筆交易，中間沒有交易的日（月）也補 0，長條圖的時間軸才不會跳格 */
  buckets: ProjectTimelineBucket[];
  expense: number;
  income: number;
  missingRateCount: number;
}

/** 交易跨幾天以內逐日畫，超過就逐月；一個月的旅行逐日看得清楚，跨年的裝修逐日就太密 */
export const PROJECT_TIMELINE_MAX_DAYS = 31;

/**
 * 專案的時間分布：依交易日期加總支出與收入。
 * 單位：第一筆到最後一筆交易（含）不超過 maxDays 天就逐日，否則逐月。
 * 沒有任何交易時 buckets 為空。
 */
export function projectTimeline(
  projectId: ID,
  transactions: readonly Transaction[],
  accountsById: ReadonlyMap<ID, Pick<Account, "currency">>,
  primaryCurrency: CurrencyCode,
  maxDays: number = PROJECT_TIMELINE_MAX_DAYS,
): ProjectTimeline {
  const own = transactions.filter((t) => t.projectId === projectId);
  let first: ISODate | undefined;
  let last: ISODate | undefined;
  for (const t of own) {
    if (!first || t.date < first) first = t.date;
    if (!last || t.date > last) last = t.date;
  }
  if (!first || !last) {
    return { unit: "day", buckets: [], expense: 0, income: 0, missingRateCount: 0 };
  }

  const days = dayjs(last).diff(dayjs(first), "day") + 1;
  const unit: TimelineUnit = days <= maxDays ? "day" : "month";
  const keyOf = (date: ISODate) => (unit === "day" ? date : monthOf(date));

  const buckets = new Map<string, ProjectTimelineBucket>();
  const step = unit === "day" ? "day" : "month";
  for (let d = dayjs(first).startOf(step); !d.isAfter(dayjs(last), step); d = d.add(1, step)) {
    const from = d.format("YYYY-MM-DD");
    const key = keyOf(from);
    const to = unit === "day" ? from : d.endOf("month").format("YYYY-MM-DD");
    buckets.set(key, { key, from, to, expense: 0, income: 0 });
  }

  let expense = 0;
  let income = 0;
  let missingRateCount = 0;
  for (const t of own) {
    // T12 退款是負的支出（incomeExpenseEffect），時間分布記在退款當天
    const effect = incomeExpenseEffect(t, accountsById.get(t.accountId), primaryCurrency);
    if (effect === undefined) continue;
    if (effect === null) {
      missingRateCount++;
      continue;
    }
    const base = effect.amount;
    const bucket = buckets.get(keyOf(t.date))!;
    if (effect.kind === "expense") {
      bucket.expense += base;
      expense += base;
    } else {
      bucket.income += base;
      income += base;
    }
  }
  return { unit, buckets: [...buckets.values()], expense, income, missingRateCount };
}
