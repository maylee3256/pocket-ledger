import { describe, expect, it } from "vitest";
import {
  countExtraFilters,
  DEFAULT_SEARCH_FILTERS,
  formatSearchPeriod,
  parseSearchFilters,
  resolveSearchPeriod,
  serializeSearchFilters,
  shouldShowYear,
  toggleCategoryId,
  toggleId,
  toTransactionQuery,
  type SearchFilters,
} from "./transactionSearch";

const parse = (qs: string) => parseSearchFilters(new URLSearchParams(qs));
const filters = (o: Partial<SearchFilters> = {}): SearchFilters => ({
  ...DEFAULT_SEARCH_FILTERS,
  ...o,
});

describe("網址參數", () => {
  it("沒有參數時是預設條件：本月、不限其他", () => {
    expect(parse("")).toEqual(DEFAULT_SEARCH_FILTERS);
    expect(serializeSearchFilters(DEFAULT_SEARCH_FILTERS)).toBe("");
  });

  it("序列化後再解析回到相同條件", () => {
    const f = filters({
      period: "custom",
      from: "2026-12-20",
      to: "2027-01-05",
      accountIds: ["cash", "a&b"],
      categoryIds: ["food"],
      tagIds: ["trip", "work"],
      types: ["expense", "transfer"],
      keyword: "便當 lunch",
    });
    expect(parse(serializeSearchFilters(f))).toEqual(f);
    expect(serializeSearchFilters(filters({ tagIds: ["trip"] }))).toBe("tag=trip");
  });

  it("不合法的值忽略或回到預設", () => {
    expect(parse("period=weekly").period).toBe("thisMonth");
    expect(parse("type=refund&type=income&type=income").types).toEqual(["income"]);
    expect(parse("period=custom&from=2026-02-30&to=2026-03-01")).toMatchObject({
      period: "custom",
      to: "2026-03-01",
    });
    expect(parse("period=custom&from=2026-02-30").from).toBeUndefined();
    expect(parse("account=&account=cash").accountIds).toEqual(["cash"]);
    expect(parse("tag=&tag=trip&tag=trip").tagIds).toEqual(["trip"]);
  });

  it("自訂起訖顛倒時對調", () => {
    expect(parse("period=custom&from=2027-01-05&to=2026-12-20")).toMatchObject({
      from: "2026-12-20",
      to: "2027-01-05",
    });
  });

  it("不是自訂期間時忽略 from / to", () => {
    const f = parse("period=thisYear&from=2026-01-01&to=2026-01-31");
    expect(f.from).toBeUndefined();
    expect(serializeSearchFilters({ ...f, from: "2026-01-01" })).toBe("period=thisYear");
  });
});

describe("期間", () => {
  it("本月、今年含頭含尾", () => {
    expect(resolveSearchPeriod(filters(), "2026-02-14")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(resolveSearchPeriod(filters({ period: "thisYear" }), "2026-02-14")).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
  });

  it("1 月的上月是前一年 12 月", () => {
    expect(resolveSearchPeriod(filters({ period: "lastMonth" }), "2027-01-31")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(resolveSearchPeriod(filters({ period: "lastMonth" }), "2026-03-31")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });

  it("自訂可只給一端", () => {
    expect(resolveSearchPeriod(filters({ period: "custom", from: "2026-05-01" }), "x")).toEqual({
      from: "2026-05-01",
      to: undefined,
    });
  });

  it("期間文字", () => {
    expect(formatSearchPeriod(filters())).toBe("本月");
    expect(formatSearchPeriod(filters({ period: "lastMonth" }))).toBe("上月");
    const custom = (from?: string, to?: string) =>
      formatSearchPeriod(filters({ period: "custom", from, to }));
    expect(custom("2026-12-20", "2027-01-05")).toBe("2026/12/20–2027/01/05");
    expect(custom("2026-12-20", "2026-12-20")).toBe("2026/12/20");
    expect(custom("2026-12-20")).toBe("2026/12/20 起");
    expect(custom(undefined, "2026-12-20")).toBe("至 2026/12/20");
    expect(custom()).toBe("全部期間");
  });

  it("跨年、不是今年或沒有起訖時顯示年份", () => {
    const today = "2026-12-12";
    expect(shouldShowYear({ from: "2026-12-01", to: "2026-12-31" }, today)).toBe(false);
    expect(shouldShowYear({ from: "2026-12-20", to: "2027-01-05" }, today)).toBe(true);
    expect(shouldShowYear({ from: "2025-12-01", to: "2025-12-31" }, "2026-01-05")).toBe(true);
    expect(shouldShowYear({ from: "2026-01-01" }, today)).toBe(true);
  });
});

describe("轉成查詢", () => {
  it("空條件只帶期間", () => {
    expect(toTransactionQuery(filters(), "2026-12-12")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("各條件原樣帶入，關鍵字去掉前後空白；空白關鍵字不帶", () => {
    expect(
      toTransactionQuery(
        filters({
          period: "custom",
          from: "2026-12-20",
          to: "2027-01-05",
          accountIds: ["cash"],
          categoryIds: ["food"],
          tagIds: ["trip"],
          types: ["expense"],
          keyword: "  便當 ",
        }),
        "2026-12-12",
      ),
    ).toEqual({
      from: "2026-12-20",
      to: "2027-01-05",
      accountIds: ["cash"],
      categoryIds: ["food"],
      tagIds: ["trip"],
      types: ["expense"],
      keyword: "便當",
    });
    expect(toTransactionQuery(filters({ keyword: "  " }), "2026-12-12").keyword).toBeUndefined();
  });

  it("countExtraFilters 不算期間", () => {
    expect(countExtraFilters(filters({ period: "thisYear" }))).toBe(0);
    expect(countExtraFilters(filters({ accountIds: ["a", "b"], keyword: "x" }))).toBe(2);
    expect(countExtraFilters(filters({ keyword: " " }))).toBe(0);
    expect(countExtraFilters(filters({ tagIds: ["trip"] }))).toBe(1);
  });
});

describe("多選切換", () => {
  it("toggleId", () => {
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleId(["a"], "b")).toEqual(["a", "b"]);
  });

  it("選主分類時移除其已選的子分類；取消時只移除自己", () => {
    const childIdsOf = (id: string) => (id === "food" ? ["lunch", "cafe"] : []);
    expect(toggleCategoryId(["lunch", "traffic"], "food", childIdsOf)).toEqual(["traffic", "food"]);
    expect(toggleCategoryId(["traffic", "food"], "food", childIdsOf)).toEqual(["traffic"]);
    expect(toggleCategoryId([], "lunch", childIdsOf)).toEqual(["lunch"]);
  });
});
