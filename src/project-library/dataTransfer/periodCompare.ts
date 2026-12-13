/**
 * 期間比較（R04）的規則：任選兩個期間（整月或自訂日期區間），比較各分類的支出或收入增減。
 *
 * - 每個期間各自用 R02 的 buildCategoryBreakdown 加總，所以「子分類併入主分類」、未分類、
 *   封存分類、外幣換算（T13，缺匯率不計入並回報筆數）、轉帳不計入，全部跟分類圓餅一致；
 *   某期間是整月時，合計也就等於 R01 該月的收入或支出。
 * - 兩邊依分類 key 合併：只在一邊出現的分類，另一邊記 0（不會被漏掉）。
 * - 增減 = B − A（A 是基準期間）。A 為 0 時沒有百分比可言（null，畫面寫「新增」）。
 * - 兩個期間可以任意選：不相鄰、跨年、長短不同、甚至重疊都照算，不做額外限制。
 */
import dayjs from "dayjs";
import type {
  Account,
  Category,
  CategoryKind,
  CurrencyCode,
  ID,
  ISODate,
  Transaction,
} from "../interface/ledger";
import { buildCategoryBreakdown, DIRECT_NAME, type CategoryShare } from "./categoryReport";
import { monthRange, type MonthKey } from "./dailyGroups";

/** 含頭含尾的日期區間，跟 listTransactions({ from, to }) 同格式 */
export interface ReportPeriod {
  from: ISODate;
  to: ISODate;
}

/** 起訖顛倒時對調，使用者先選了較晚的起日也能比 */
export function normalizePeriod(period: ReportPeriod): ReportPeriod {
  return period.from <= period.to ? period : { from: period.to, to: period.from };
}

export function periodOfMonth(month: MonthKey): ReportPeriod {
  return monthRange(month);
}

/** 期間剛好是某個整月時回傳該月，否則 null */
export function wholeMonthOf(period: ReportPeriod): MonthKey | null {
  const month = period.from.slice(0, 7);
  const range = monthRange(month);
  return range.from === period.from && range.to === period.to ? month : null;
}

/** 期間的天數（含頭含尾），畫面提示兩段長短不同時用 */
export function periodDays(period: ReportPeriod): number {
  const p = normalizePeriod(period);
  return dayjs(p.to).diff(dayjs(p.from), "day") + 1;
}

/**
 * 期間的簡短標題：整月「2026/11」；同年「2026/11/5–12/4」；跨年「2025/12/20–2026/1/5」；單日「2026/11/5」。
 */
export function periodLabel(period: ReportPeriod): string {
  const p = normalizePeriod(period);
  const month = wholeMonthOf(p);
  if (month) return `${month.slice(0, 4)}/${Number(month.slice(5))}`;
  const [fy, fm, fd] = p.from.split("-").map(Number);
  const [ty, tm, td] = p.to.split("-").map(Number);
  const from = `${fy}/${fm}/${fd}`;
  if (p.from === p.to) return from;
  return fy === ty ? `${from}–${tm}/${td}` : `${from}–${ty}/${tm}/${td}`;
}

/** 只留期間內的交易（呼叫端若已用 listTransactions(period) 查過，結果不變） */
export function transactionsInPeriod(
  transactions: readonly Transaction[],
  period: ReportPeriod,
): Transaction[] {
  const p = normalizePeriod(period);
  return transactions.filter((tx) => tx.date >= p.from && tx.date <= p.to);
}

export interface CategoryDelta {
  /** 跟 R02 CategoryShare 同一套 key：分類 id、UNCATEGORIZED_KEY、`<主分類 id>:direct` */
  key: string;
  categoryId?: ID;
  name: string;
  icon?: string;
  /** 期間 A（基準）的金額，主幣別整數最小單位 */
  a: number;
  /** 期間 B 的金額 */
  b: number;
  /** b − a */
  diff: number;
  /** 增減百分比（小數一位）；a 為 0 時 null */
  changePercent: number | null;
  /** 主分類層才有：各子分類＋「未細分」的增減；兩邊都沒有子分類交易時為空 */
  children: CategoryDelta[];
}

export interface PeriodSide {
  total: number;
  count: number;
  missingRateCount: number;
}

export interface PeriodComparison {
  kind: CategoryKind;
  a: PeriodSide;
  b: PeriodSide;
  /** 合計的增減 */
  total: Omit<CategoryDelta, "key" | "name" | "children" | "categoryId" | "icon">;
  /** 主分類，依增減幅度（絕對值）由大到小 */
  rows: CategoryDelta[];
}

/** (b − a) / a 的百分比，小數一位；a 為 0 → null */
export function changePercent(a: number, b: number): number | null {
  if (a === 0) return null;
  return Math.round(((b - a) * 1000) / Math.abs(a)) / 10;
}

function delta(
  base: Pick<CategoryShare, "key" | "categoryId" | "name" | "icon">,
  a: number,
  b: number,
): CategoryDelta {
  return {
    key: base.key,
    categoryId: base.categoryId,
    name: base.name,
    icon: base.icon,
    a,
    b,
    diff: b - a,
    changePercent: changePercent(a, b),
    children: [],
  };
}

/** 增減絕對值大的在前；同幅度依較大的一邊金額，再依 key，結果才穩定 */
function compareDeltas(x: CategoryDelta, y: CategoryDelta): number {
  const byDiff = Math.abs(y.diff) - Math.abs(x.diff);
  if (byDiff !== 0) return byDiff;
  const bySize = Math.max(y.a, y.b) - Math.max(x.a, x.b);
  if (bySize !== 0) return bySize;
  return x.key < y.key ? -1 : x.key > y.key ? 1 : 0;
}

const isDirectKey = (key: string) => key.endsWith(":direct");

/**
 * 主分類的子分類明細。R02 在某期間沒有子分類交易時 children 是空的（金額全記在主分類本身），
 * 但另一期間可能有；這時把整筆當成「未細分」，兩邊的子分類加總才都等於主分類金額。
 */
function childSharesOf(share: CategoryShare): CategoryShare[] {
  if (share.children.length > 0) return share.children;
  if (!share.categoryId) return [];
  return [
    {
      key: `${share.categoryId}:direct`,
      name: DIRECT_NAME,
      icon: share.icon,
      amount: share.amount,
      count: share.count,
      children: [],
    },
  ];
}

function mergeShares(
  sharesA: readonly CategoryShare[],
  sharesB: readonly CategoryShare[],
  withChildren: boolean,
): CategoryDelta[] {
  const byKey = new Map<string, { a?: CategoryShare; b?: CategoryShare }>();
  for (const s of sharesA) byKey.set(s.key, { a: s });
  for (const s of sharesB) byKey.set(s.key, { ...byKey.get(s.key), b: s });

  return [...byKey.values()]
    .map(({ a, b }) => {
      // 名稱、圖示以較新的 B 為準（兩邊來自同一份分類表，通常一樣）
      const row = delta((b ?? a)!, a?.amount ?? 0, b?.amount ?? 0);
      if (withChildren) {
        const children = mergeShares(a ? childSharesOf(a) : [], b ? childSharesOf(b) : [], false);
        // 兩邊都只有「未細分」＝這個主分類沒有子分類交易，不必展開
        row.children = children.some((c) => !isDirectKey(c.key)) ? children : [];
      }
      return row;
    })
    .sort(compareDeltas);
}

/**
 * transactionsA／B 分別是兩個期間的交易（listTransactions(period) 的結果，或用 transactionsInPeriod 篩過）。
 */
export function buildPeriodComparison(
  transactionsA: readonly Transaction[],
  transactionsB: readonly Transaction[],
  categories: readonly Category[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  kind: CategoryKind,
  mainCurrency: CurrencyCode,
): PeriodComparison {
  const a = buildCategoryBreakdown(transactionsA, categories, accounts, kind, mainCurrency);
  const b = buildCategoryBreakdown(transactionsB, categories, accounts, kind, mainCurrency);
  return {
    kind,
    a: { total: a.total, count: a.count, missingRateCount: a.missingRateCount },
    b: { total: b.total, count: b.count, missingRateCount: b.missingRateCount },
    total: {
      a: a.total,
      b: b.total,
      diff: b.total - a.total,
      changePercent: changePercent(a.total, b.total),
    },
    rows: mergeShares(a.slices, b.slices, true),
  };
}
