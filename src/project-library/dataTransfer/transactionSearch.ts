/**
 * 搜尋與篩選（L02）的畫面條件：URL query string ↔ 篩選條件 ↔ TransactionQuery。
 * 條件放在網址上，從其他頁返回或重新整理都還在；這裡全是純函式，解析規則有單元測試。
 * 真正的過濾規則在 transactionQuery.ts（兩種資料來源共用）。
 */
import dayjs from "dayjs";
import type { TransactionQuery } from "../fetcher/LedgerSource";
import type { ID, ISODate, TransactionType } from "../interface/ledger";
import { isValidISODate, TRANSACTION_TYPE_OPTIONS } from "./transactions";

export type SearchPeriodPreset = "thisMonth" | "lastMonth" | "thisYear" | "custom";

export const SEARCH_PERIOD_OPTIONS: readonly { value: SearchPeriodPreset; label: string }[] = [
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
  { value: "thisYear", label: "今年" },
  { value: "custom", label: "自訂" },
];

export interface SearchFilters {
  /** 預設本月。本月／上月／今年存的是「相對今天」，隔天再打開仍是當時的本月 */
  period: SearchPeriodPreset;
  /** 只有 custom 使用；含頭含尾，可只給一端 */
  from?: ISODate;
  to?: ISODate;
  accountIds: ID[];
  categoryIds: ID[];
  /** T06 標籤多選：貼了任一個就符合 */
  tagIds: ID[];
  types: TransactionType[];
  keyword: string;
}

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  period: "thisMonth",
  accountIds: [],
  categoryIds: [],
  tagIds: [],
  types: [],
  keyword: "",
};

/** URL 參數名稱；多選用重複參數（account=a&account=b），id 不必另外跳脫逗號 */
const PARAM = {
  period: "period",
  from: "from",
  to: "to",
  account: "account",
  category: "category",
  tag: "tag",
  type: "type",
  keyword: "q",
} as const;

const PERIODS = new Set<string>(SEARCH_PERIOD_OPTIONS.map((o) => o.value));
const TYPES = new Set<string>(TRANSACTION_TYPE_OPTIONS.map((o) => o.value));
const unique = <T>(values: readonly T[]) => [...new Set(values)];

/** URLSearchParams 的唯讀部分；Next 的 ReadonlyURLSearchParams 也符合 */
export interface SearchParamsLike {
  get(name: string): string | null;
  getAll(name: string): string[];
}

/**
 * 解析網址參數。手動改網址或舊連結可能帶進不合法的值：未知期間回到本月、
 * 不存在的日期與未知類型直接忽略、起訖顛倒時對調，不會讓頁面壞掉。
 */
export function parseSearchFilters(params: SearchParamsLike): SearchFilters {
  const rawPeriod = params.get(PARAM.period) ?? "";
  const period = PERIODS.has(rawPeriod) ? (rawPeriod as SearchPeriodPreset) : "thisMonth";
  const filters: SearchFilters = {
    period,
    accountIds: unique(params.getAll(PARAM.account).filter(Boolean)),
    categoryIds: unique(params.getAll(PARAM.category).filter(Boolean)),
    tagIds: unique(params.getAll(PARAM.tag).filter(Boolean)),
    types: unique(params.getAll(PARAM.type).filter((t) => TYPES.has(t))) as TransactionType[],
    keyword: params.get(PARAM.keyword) ?? "",
  };
  if (period === "custom") {
    const date = (name: string) => {
      const value = params.get(name) ?? "";
      return isValidISODate(value) ? value : undefined;
    };
    let from = date(PARAM.from);
    let to = date(PARAM.to);
    if (from && to && from > to) [from, to] = [to, from];
    if (from) filters.from = from;
    if (to) filters.to = to;
  }
  return filters;
}

/** 轉成 query string（不含「?」）；預設值不寫，預設條件的網址就是乾淨的 /search/ */
export function serializeSearchFilters(filters: SearchFilters): string {
  const params = new URLSearchParams();
  if (filters.period !== "thisMonth") params.set(PARAM.period, filters.period);
  if (filters.period === "custom") {
    if (filters.from) params.set(PARAM.from, filters.from);
    if (filters.to) params.set(PARAM.to, filters.to);
  }
  for (const id of filters.accountIds) params.append(PARAM.account, id);
  for (const id of filters.categoryIds) params.append(PARAM.category, id);
  for (const id of filters.tagIds) params.append(PARAM.tag, id);
  for (const type of filters.types) params.append(PARAM.type, type);
  if (filters.keyword) params.set(PARAM.keyword, filters.keyword);
  return params.toString();
}

export interface DateRange {
  from?: ISODate;
  to?: ISODate;
}

/** 期間 → 含頭含尾的起訖日期。today 由呼叫端傳入，測試才能固定日期（含 1 月的「上月」跨年） */
export function resolveSearchPeriod(filters: SearchFilters, today: ISODate): DateRange {
  const d = dayjs(today);
  const fmt = (x: dayjs.Dayjs) => x.format("YYYY-MM-DD");
  switch (filters.period) {
    case "thisMonth":
      return { from: fmt(d.startOf("month")), to: fmt(d.endOf("month")) };
    case "lastMonth": {
      const last = d.startOf("month").subtract(1, "month");
      return { from: fmt(last), to: fmt(last.endOf("month")) };
    }
    case "thisYear":
      return { from: fmt(d.startOf("year")), to: fmt(d.endOf("year")) };
    case "custom":
      return { from: filters.from, to: filters.to };
  }
}

/** 篩選條件 → 資料來源的查詢；空白關鍵字不帶，空陣列不帶 */
export function toTransactionQuery(filters: SearchFilters, today: ISODate): TransactionQuery {
  const query: TransactionQuery = { ...resolveSearchPeriod(filters, today) };
  if (filters.accountIds.length) query.accountIds = filters.accountIds;
  if (filters.categoryIds.length) query.categoryIds = filters.categoryIds;
  if (filters.tagIds.length) query.tagIds = filters.tagIds;
  if (filters.types.length) query.types = filters.types;
  const keyword = filters.keyword.trim();
  if (keyword) query.keyword = keyword;
  return query;
}

/**
 * 結果列表的日期要不要顯示年份：期間跨年、不是今年、或沒有起訖（可能橫跨多年）時顯示，
 * 否則「1月2日」會分不出是哪一年。
 */
export function shouldShowYear(range: DateRange, today: ISODate): boolean {
  if (!range.from || !range.to) return true;
  const year = today.slice(0, 4);
  return range.from.slice(0, 4) !== year || range.to.slice(0, 4) !== year;
}

/** 期間按鈕上的文字：預設期間用名稱，自訂顯示起訖 */
export function formatSearchPeriod(filters: SearchFilters): string {
  if (filters.period !== "custom") {
    return SEARCH_PERIOD_OPTIONS.find((o) => o.value === filters.period)?.label ?? "";
  }
  const short = (date: ISODate) => date.replaceAll("-", "/");
  const { from, to } = filters;
  if (from && to) return from === to ? short(from) : `${short(from)}–${short(to)}`;
  if (from) return `${short(from)} 起`;
  if (to) return `至 ${short(to)}`;
  return "全部期間";
}

/** 期間以外，使用者另外設了幾項條件（帳戶、分類、標籤、類型、關鍵字）；給「清除條件」判斷用 */
export function countExtraFilters(filters: SearchFilters): number {
  return (
    (filters.accountIds.length ? 1 : 0) +
    (filters.categoryIds.length ? 1 : 0) +
    (filters.tagIds.length ? 1 : 0) +
    (filters.types.length ? 1 : 0) +
    (filters.keyword.trim() ? 1 : 0)
  );
}

/** 多選切換：有就移除、沒有就加入，保持原本順序 */
export function toggleId<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/**
 * 分類多選的切換規則：主分類已含子分類，所以選了主分類就把它底下已選的子分類拿掉，
 * 網址與條件才不會重複；主分類被選時，子分類不能單獨切換（畫面上顯示為已含）。
 */
export function toggleCategoryId(
  selected: readonly ID[],
  id: ID,
  childIdsOf: (rootId: ID) => readonly ID[],
): ID[] {
  if (selected.includes(id)) return selected.filter((v) => v !== id);
  const children = new Set(childIdsOf(id));
  return [...selected.filter((v) => !children.has(v)), id];
}
