/**
 * 自訂報表的規則。報表分兩種：
 * - 統計（stat）：一段期間（月、年或自訂起訖）的總覽、分類、排行。
 * - 比較（compare）：多個月份或年份並排，看各分類的總額與平均。
 * 兩種都可以用帳戶、分類、標籤、專案篩選，每一欄可選「納入」或「排除」。報表都存 localStorage，匯出備份時一併寫進備份檔；
 * 預設報表（defaultReports）只是第一次開報表頁時先放進清單的一般報表，可以修改、刪除、另存。
 */
import dayjs from "dayjs";
import { z } from "zod";
import type {
  Account,
  Category,
  CategoryKind,
  CurrencyCode,
  ID,
  ISODate,
  Transaction,
} from "../interface/ledger";
import { buildCategoryBreakdown, type CategoryShare } from "./categoryReport";
import { incomeExpenseEffect, isRefund } from "./currency";
import { addMonths, monthOf, monthRange, type MonthKey } from "./dailyGroups";
import { DEFAULT_ID_PREFIX } from "./defaultLedgerData";
import { expandCategoryIds } from "./transactionQuery";

const ids = z.array(z.string()).default([]);
export const FILTER_FIELDS = ["accountIds", "categoryIds", "tagIds", "projectIds"] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
const filterSchema = z.object({
  accountIds: ids,
  categoryIds: ids,
  tagIds: ids,
  projectIds: ids,
  /** 用「排除」的欄位：選到的不算；其他欄位是「納入」：只算選到的 */
  excluded: z.array(z.enum(FILTER_FIELDS)).default([]),
});
export type ReportFilter = z.infer<typeof filterSchema>;

export const EMPTY_FILTER: ReportFilter = {
  accountIds: [],
  categoryIds: [],
  tagIds: [],
  projectIds: [],
  excluded: [],
};

const statSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.literal("stat"),
  unit: z.enum(["month", "year", "all", "custom"]),
  /** 只有 custom 使用；留空代表不限 */
  from: z.string().optional(),
  to: z.string().optional(),
  filter: filterSchema,
});

const compareSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.literal("compare"),
  unit: z.enum(["month", "year"]),
  kind: z.enum(["expense", "income"]),
  /** 沒指定起訖時：到本期為止的最近幾期 */
  count: z.number().int().positive(),
  /** 指定區間：month 是 YYYY-MM、year 是 YYYY */
  from: z.string().optional(),
  to: z.string().optional(),
  /** 表格或趨勢圖 */
  display: z.enum(["table", "chart"]).default("table"),
  filter: filterSchema,
});

const reportSchema = z.discriminatedUnion("type", [statSchema, compareSchema]);
export type StatReport = z.infer<typeof statSchema>;
export type CompareReport = z.infer<typeof compareSchema>;
export type CustomReport = z.infer<typeof reportSchema>;
export type ReportType = CustomReport["type"];

export const DEFAULT_REPORT_IDS = [
  "default:monthly",
  "default:yearly",
  "default:investment",
  "default:expense",
  "default:income",
  "default:expense-yearly",
  "default:income-yearly",
  "default:investment-income",
] as const;

/** 預設的「投資」收入主分類：新資料庫是 default-cat-investment，匯入的資料只能依名稱找 */
export function investmentCategoryIds(categories: readonly Category[]): ID[] {
  const parents = categories.filter((c) => c.kind === "income" && !c.parentId);
  const found =
    parents.find((c) => c.id === `${DEFAULT_ID_PREFIX}cat-investment`) ??
    parents.find((c) => c.name.trim() === "投資");
  return found ? [found.id] : [];
}

/** 預設報表；投資相關的篩選用當下的帳戶、分類帶入，之後就是一般報表 */
export function defaultReports(
  accounts: readonly Account[],
  categories: readonly Category[],
): CustomReport[] {
  const stat = (
    id: string,
    name: string,
    unit: StatReport["unit"],
    filter: Partial<ReportFilter> = {},
  ): StatReport => ({ id, name, type: "stat", unit, filter: { ...EMPTY_FILTER, ...filter } });
  const compare = (
    id: string,
    name: string,
    unit: CompareReport["unit"],
    kind: CategoryKind,
    filter: Partial<ReportFilter> = {},
  ): CompareReport => ({
    id,
    name,
    type: "compare",
    unit,
    kind,
    count: unit === "month" ? 6 : 3,
    display: "table",
    filter: { ...EMPTY_FILTER, ...filter },
  });
  const investmentAccounts = accounts
    .filter((a) => a.type === "investment" && !a.archived)
    .map((a) => a.id);

  return [
    stat("default:monthly", "每月報表", "month"),
    stat("default:yearly", "年度報表", "year"),
    stat("default:investment", "投資報表", "year", { accountIds: investmentAccounts }),
    compare("default:expense", "支出", "month", "expense"),
    compare("default:income", "收入", "month", "income"),
    compare("default:expense-yearly", "年支出", "year", "expense"),
    compare("default:income-yearly", "年收入", "year", "income"),
    compare("default:investment-income", "投資利息", "month", "income", {
      categoryIds: investmentCategoryIds(categories),
    }),
  ];
}

/** 讀回自訂報表；壞掉的項目略過，不讓整頁打不開 */
export function parseCustomReports(raw: string | null): CustomReport[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.flatMap((item) => {
      const result = reportSchema.safeParse(item);
      return result.success ? [result.data] : [];
    });
  } catch {
    return [];
  }
}

export interface OpenRange {
  from?: ISODate;
  to?: ISODate;
}

/** 統計報表目前看的期間；month／year 跟著頁面上的月份走 */
export function statRange(report: StatReport, month: MonthKey): OpenRange {
  switch (report.unit) {
    case "month":
      return monthRange(month);
    case "year": {
      const year = month.slice(0, 4);
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
    case "all":
      return {};
    case "custom": {
      const { from, to } = report;
      return from && to && from > to ? { from: to, to: from } : { from, to };
    }
  }
}

/**
 * 套用報表篩選。每一欄沒選就不限；選了的話：
 * - 納入：帳戶（轉出或轉入其一）、分類（含子分類）、標籤（任一）、專案符合才算
 * - 排除：符合的不算；沒有分類、標籤、專案的交易不受該欄排除影響
 * 不同欄之間要同時成立。
 */
export function filterReportTransactions(
  transactions: readonly Transaction[],
  filter: ReportFilter,
  categories: readonly Category[],
): Transaction[] {
  const excluded = new Set(filter.excluded);
  const set = (list: readonly ID[]) => (list.length > 0 ? new Set(list) : undefined);
  const accountIds = set(filter.accountIds);
  const categoryIds =
    filter.categoryIds.length > 0 ? expandCategoryIds(filter.categoryIds, categories) : undefined;
  const tagIds = set(filter.tagIds);
  const projectIds = set(filter.projectIds);

  const hits: Record<FilterField, (tx: Transaction) => boolean> = {
    accountIds: (tx) =>
      accountIds!.has(tx.accountId) ||
      (tx.toAccountId !== undefined && accountIds!.has(tx.toAccountId)),
    categoryIds: (tx) => tx.categoryId !== undefined && categoryIds!.has(tx.categoryId),
    tagIds: (tx) => tx.tagIds?.some((id) => tagIds!.has(id)) ?? false,
    projectIds: (tx) => tx.projectId !== undefined && projectIds!.has(tx.projectId),
  };
  const active = FILTER_FIELDS.filter((field) => filter[field].length > 0);

  return transactions.filter((tx) =>
    active.every((field) => hits[field](tx) !== excluded.has(field)),
  );
}

/** 報表有沒有任何篩選條件 */
export function hasReportFilter(filter: ReportFilter): boolean {
  return FILTER_FIELDS.some((field) => filter[field].length > 0);
}

export type OverviewKey = "expense" | "income" | "lend" | "collect";

export interface OverviewRow {
  key: OverviewKey;
  label: string;
  count: number;
  /** 主幣別整數最小單位，一律正數（淨退款可能讓支出變負） */
  amount: number;
}

export interface Overview {
  rows: OverviewRow[];
  count: number;
  /** 收入 − 支出；借還款只是錢換地方，不計入 */
  net: number;
  missingRateCount: number;
}

const OVERVIEW_LABELS: readonly [OverviewKey, string][] = [
  ["expense", "支出"],
  ["income", "收入"],
  ["lend", "代墊"],
  ["collect", "收款"],
];

/**
 * 借還款是「一般帳戶 ⇄ 往來對象」的轉帳（debts.ts），依錢的方向分兩列：
 * 錢給對方（代墊，舊紀錄的還款也是）算代墊；對方給我（收款，舊紀錄的借入也是）算收款。
 * 自己帳戶之間的轉帳、餘額調整不列。
 */
function debtKey(tx: Transaction, byId: ReadonlyMap<ID, Account>): OverviewKey | undefined {
  const types = [tx.accountId, tx.toAccountId].map((id) => (id ? byId.get(id)?.type : undefined));
  if (types.includes("adjustment")) return undefined;
  if (types[1] === "debt") return types[0] === "debt" ? undefined : "lend";
  if (types[0] === "debt") return "collect";
  return undefined;
}

export function buildOverview(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  mainCurrency: CurrencyCode,
): Overview {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const rows = new Map(
    OVERVIEW_LABELS.map(([key, label]) => [key, { key, label, count: 0, amount: 0 }]),
  );
  let missingRateCount = 0;

  for (const tx of transactions) {
    if (tx.type === "transfer") {
      const key = debtKey(tx, byId);
      if (!key) continue;
      const amount =
        byId.get(tx.accountId)?.currency === mainCurrency
          ? tx.amount
          : tx.toAccountId && byId.get(tx.toAccountId)?.currency === mainCurrency
            ? tx.toAmount
            : undefined;
      if (amount === undefined) {
        missingRateCount++;
        continue;
      }
      const row = rows.get(key)!;
      row.count++;
      row.amount += amount;
      continue;
    }
    const effect = incomeExpenseEffect(tx, byId.get(tx.accountId), mainCurrency);
    if (!effect) {
      missingRateCount++;
      continue;
    }
    const row = rows.get(effect.kind)!;
    row.count++;
    row.amount += effect.amount;
  }

  const list = [...rows.values()];
  return {
    // 支出、收入固定列出；其他沒有紀錄就不佔版面
    rows: list.filter((r) => r.count > 0 || r.key === "expense" || r.key === "income"),
    count: list.reduce((sum, r) => sum + r.count, 0),
    net: rows.get("income")!.amount - rows.get("expense")!.amount,
    missingRateCount,
  };
}

/** 金額最大的幾筆支出（退款不算） */
export function topExpenses(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  mainCurrency: CurrencyCode,
  limit = 3,
): { transaction: Transaction; amount: number }[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return transactions
    .flatMap((transaction) => {
      if (transaction.type !== "expense" || isRefund(transaction)) return [];
      const effect = incomeExpenseEffect(
        transaction,
        byId.get(transaction.accountId),
        mainCurrency,
      );
      return effect ? [{ transaction, amount: effect.amount }] : [];
    })
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit);
}

/** 一次最多比較幾期，避免手機上的圖擠成一團 */
export const MAX_PERIODS = 60;

/** 比較報表的各期 key，由舊到新：month → YYYY-MM、year → YYYY */
export function comparePeriods(report: CompareReport, today: ISODate): string[] {
  const { unit } = report;
  const current = unit === "month" ? monthOf(today) : today.slice(0, 4);
  const shift = (key: string, delta: number) =>
    unit === "month" ? addMonths(key, delta) : String(Number(key) + delta);
  const valid = (key?: string) =>
    key && (unit === "month" ? /^\d{4}-(0[1-9]|1[0-2])$/ : /^\d{4}$/).test(key) ? key : undefined;

  let to = valid(report.to) ?? current;
  let from = valid(report.from) ?? shift(to, 1 - report.count);
  if (from > to) [from, to] = [to, from];

  const keys: string[] = [];
  for (let key = to; key >= from && keys.length < MAX_PERIODS; key = shift(key, -1)) {
    keys.unshift(key);
  }
  return keys;
}

export function periodsRange(periods: readonly string[]): { from: ISODate; to: ISODate } {
  const first = periods[0];
  const last = periods[periods.length - 1];
  return first.length === 4
    ? { from: `${first}-01-01`, to: `${last}-12-31` }
    : { from: monthRange(first).from, to: monthRange(last).to };
}

export function periodShortLabel(key: string, index: number): string {
  if (key.length === 4) return key;
  const month = Number(key.slice(5));
  return index === 0 || month === 1 ? `${key.slice(0, 4)}/${month}` : `${month}月`;
}

export interface CategoryStat {
  key: string;
  name: string;
  icon?: string;
  /** 與 periods 同順序 */
  values: number[];
  total: number;
  average: number;
  children: CategoryStat[];
}

export interface PeriodStats {
  periods: string[];
  totals: number[];
  total: number;
  average: number;
  /** 平均的分母：第一個有紀錄的期間起，到本期為止（未來的期間不算） */
  averagedPeriods: number;
  /** 依總額由大到小 */
  rows: CategoryStat[];
  missingRateCount: number;
}

export function buildPeriodStats(
  transactions: readonly Transaction[],
  categories: readonly Category[],
  accounts: readonly Account[],
  kind: CategoryKind,
  mainCurrency: CurrencyCode,
  periods: readonly string[],
  today: ISODate,
): PeriodStats {
  const width = periods[0]?.length ?? 7;
  const breakdowns = periods.map((period) =>
    buildCategoryBreakdown(
      transactions.filter((tx) => tx.date.slice(0, width) === period),
      categories,
      accounts,
      kind,
      mainCurrency,
    ),
  );
  const totals = breakdowns.map((b) => b.total);

  const first = breakdowns.findIndex((b) => b.count > 0);
  const current = dayjs(today).format("YYYY-MM").slice(0, width);
  const averagedPeriods =
    first < 0 ? 0 : periods.filter((p, i) => i >= first && p <= current).length;
  // 只有未來的紀錄時分母是 0，平均就記 0
  const averageOf = (values: number[]) =>
    averagedPeriods === 0
      ? 0
      : Math.round(
          values.reduce((s, v, i) => s + (periods[i] <= current ? v : 0), 0) / averagedPeriods,
        );

  function merge(lists: CategoryShare[][]): CategoryStat[] {
    const byKey = new Map<string, (CategoryShare | undefined)[]>();
    lists.forEach((list, i) => {
      for (const share of list) {
        let slots = byKey.get(share.key);
        if (!slots) byKey.set(share.key, (slots = Array(periods.length).fill(undefined)));
        slots[i] = share;
      }
    });
    return [...byKey.entries()]
      .map(([key, slots]) => {
        const sample = slots.findLast((s) => s)!;
        const values = slots.map((s) => s?.amount ?? 0);
        const hasChildren = slots.some((s) => s && s.children.length > 0);
        return {
          key,
          name: sample.name,
          icon: sample.icon,
          values,
          total: values.reduce((sum, v) => sum + v, 0),
          average: averageOf(values),
          children: hasChildren
            ? merge(
                slots.map((s) => {
                  if (!s) return [];
                  // 這一期沒有子分類交易時，整筆算「未細分」，子分類加總才等於主分類
                  return s.children.length > 0
                    ? s.children
                    : [{ ...s, key: `${key}:direct`, name: "未細分", children: [] }];
                }),
              )
            : [],
        };
      })
      .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  }

  return {
    periods: [...periods],
    totals,
    total: totals.reduce((s, v) => s + v, 0),
    average: averageOf(totals),
    averagedPeriods,
    rows: merge(breakdowns.map((b) => b.slices)),
    missingRateCount: breakdowns.reduce((s, b) => s + b.missingRateCount, 0),
  };
}

/**
 * 暫時排除某些分類（主分類或子分類）後重算各期總額、合計與平均。
 * 被排除的列保留原數字供畫面顯示成「未納入」；有子分類被排除的主分類，數字會扣掉那些子分類。
 * 平均取各列平均相加，與表格上各列加起來一致。
 */
export function excludeCategories(stats: PeriodStats, excluded: ReadonlySet<string>): PeriodStats {
  if (excluded.size === 0) return stats;
  const rows = stats.rows.map((row) => {
    const dropped = row.children.filter((c) => excluded.has(c.key));
    if (excluded.has(row.key) || dropped.length === 0) return row;
    const values = row.values.map((v, i) => v - dropped.reduce((s, c) => s + c.values[i], 0));
    return {
      ...row,
      values,
      total: values.reduce((s, v) => s + v, 0),
      average: row.average - dropped.reduce((s, c) => s + c.average, 0),
    };
  });
  const included = rows.filter((row) => !excluded.has(row.key));
  const totals = stats.periods.map((_, i) => included.reduce((s, row) => s + row.values[i], 0));
  return {
    ...stats,
    rows,
    totals,
    total: totals.reduce((s, v) => s + v, 0),
    average: included.reduce((s, row) => s + row.average, 0),
  };
}
