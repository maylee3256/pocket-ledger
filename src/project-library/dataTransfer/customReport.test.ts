import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  buildOverview,
  buildPeriodStats,
  comparePeriods,
  defaultReports,
  EMPTY_FILTER,
  excludeCategories,
  filterReportTransactions,
  investmentCategoryIds,
  parseCustomReports,
  periodsRange,
  statRange,
  topExpenses,
  type CompareReport,
  type StatReport,
} from "./customReport";

const account = (id: string, type: Account["type"] = "cash"): Account => ({
  id,
  name: id,
  type,
  currency: "TWD",
  initialBalance: 0,
  archived: false,
  sortOrder: 0,
});
const accounts = [account("cash"), account("bank"), account("friend", "debt")];
const categories: Category[] = [
  { id: "food", name: "飲食", kind: "expense", archived: false, sortOrder: 0 },
  { id: "lunch", name: "午餐", kind: "expense", parentId: "food", archived: false, sortOrder: 0 },
];

let seq = 0;
const tx = (patch: Partial<Transaction>): Transaction => ({
  id: `t${seq++}`,
  type: "expense",
  amount: 100,
  accountId: "cash",
  date: "2026-12-01",
  createdAt: seq,
  updatedAt: seq,
  ...patch,
});

const compareReport = (patch: Partial<CompareReport> = {}): CompareReport => ({
  id: "c",
  name: "c",
  type: "compare",
  unit: "month",
  kind: "expense",
  count: 3,
  display: "table",
  filter: EMPTY_FILTER,
  ...patch,
});

describe("報表期間", () => {
  const report = defaultReports([], [])[1] as StatReport;

  it("年度報表取整年，自訂起訖顛倒時對調", () => {
    expect(statRange(report, "2026-05")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(statRange({ ...report, unit: "all" }, "2026-05")).toEqual({});
    expect(
      statRange({ ...report, unit: "custom", from: "2026-08-09", to: "2026-08-01" }, "2026-05"),
    ).toEqual({ from: "2026-08-01", to: "2026-08-09" });
  });

  it("比較期間：最近幾期、指定區間、跨年", () => {
    expect(comparePeriods(compareReport(), "2026-01-15")).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
    ]);
    expect(
      comparePeriods(compareReport({ unit: "year", from: "2026", to: "2024" }), "2026-12-13"),
    ).toEqual(["2024", "2025", "2026"]);
    expect(periodsRange(["2025-12", "2026-02"])).toEqual({
      from: "2025-12-01",
      to: "2026-02-28",
    });
  });
});

describe("篩選與總覽", () => {
  it("分類含子分類，專案與標籤同時成立才列出", () => {
    const list = [
      tx({ categoryId: "lunch", projectId: "p", tagIds: ["x"] }),
      tx({ categoryId: "lunch", tagIds: ["x"] }),
      tx({ projectId: "p" }),
    ];
    const filter = { ...EMPTY_FILTER, categoryIds: ["food"], tagIds: ["x"], projectIds: ["p"] };
    expect(filterReportTransactions(list, filter, categories)).toEqual([list[0]]);
  });

  it("排除：選到的不算，沒有該欄資料的照算；可跟納入混用", () => {
    const list = [
      tx({ categoryId: "lunch", projectId: "p" }),
      tx({ categoryId: "lunch" }),
      tx({ type: "transfer", accountId: "cash", toAccountId: "bank" }),
      tx({ accountId: "bank", categoryId: "other" }),
    ];
    const exclude = (patch: Partial<typeof EMPTY_FILTER>) =>
      filterReportTransactions(list, { ...EMPTY_FILTER, ...patch }, categories);
    expect(exclude({ categoryIds: ["food"], excluded: ["categoryIds"] })).toEqual([
      list[2],
      list[3],
    ]);
    expect(exclude({ projectIds: ["p"], excluded: ["projectIds"] })).toEqual(list.slice(1));
    // 轉帳的轉入帳戶也算碰到
    expect(exclude({ accountIds: ["bank"], excluded: ["accountIds"] })).toEqual(list.slice(0, 2));
    expect(exclude({ accountIds: ["cash"], projectIds: ["p"], excluded: ["projectIds"] })).toEqual([
      list[1],
      list[2],
    ]);
  });

  it("借還款依方向分代墊、收款兩列，自己帳戶互轉不列，都不算進結餘", () => {
    const transfer = (accountId: string, toAccountId: string, note?: string) =>
      tx({ type: "transfer", accountId, toAccountId, note });
    const overview = buildOverview(
      [
        tx({ amount: 30 }),
        tx({ type: "income", amount: 100 }),
        transfer("cash", "bank"),
        transfer("cash", "friend", "代墊"),
        transfer("friend", "cash", "收款・晚餐"),
        transfer("friend", "cash", "借入"),
        transfer("cash", "friend", "還款"),
      ],
      accounts,
      "TWD",
    );
    expect(overview.rows.map((r) => [r.key, r.count])).toEqual([
      ["expense", 1],
      ["income", 1],
      ["lend", 2],
      ["collect", 2],
    ]);
    expect(overview.count).toBe(6);
    expect(overview.net).toBe(70);
  });

  it("最大支出由大到小", () => {
    const top = topExpenses(
      [tx({ amount: 1 }), tx({ amount: 9 }), tx({ amount: 5 })],
      accounts,
      "TWD",
      2,
    );
    expect(top.map((t) => t.amount)).toEqual([9, 5]);
  });
});

describe("多期比較", () => {
  it("總額、平均（從第一筆紀錄起算）與子分類", () => {
    const stats = buildPeriodStats(
      [
        tx({ date: "2026-11-02", amount: 100, categoryId: "food" }),
        tx({ date: "2026-12-02", amount: 200, categoryId: "lunch" }),
      ],
      categories,
      accounts,
      "expense",
      "TWD",
      ["2026-10", "2026-11", "2026-12"],
      "2026-12-13",
    );
    expect(stats.totals).toEqual([0, 100, 200]);
    expect([stats.total, stats.average, stats.averagedPeriods]).toEqual([300, 150, 2]);
    expect(stats.rows[0].values).toEqual([0, 100, 200]);
    expect(stats.rows[0].children.map((c) => [c.name, c.total])).toEqual([
      ["午餐", 200],
      ["未細分", 100],
    ]);
  });
});

describe("暫時排除分類", () => {
  const cats: Category[] = [
    ...categories,
    { id: "fun", name: "娛樂", kind: "expense", archived: false, sortOrder: 1 },
  ];
  const stats = buildPeriodStats(
    [
      tx({ date: "2026-11-02", amount: 100, categoryId: "food" }),
      tx({ date: "2026-12-02", amount: 300, categoryId: "fun" }),
    ],
    cats,
    accounts,
    "expense",
    "TWD",
    ["2026-11", "2026-12"],
    "2026-12-13",
  );

  it("沒排除時原樣回傳", () => {
    expect(excludeCategories(stats, new Set())).toBe(stats);
  });

  it("排除子分類：主分類數字扣掉該子分類", () => {
    const withChild = buildPeriodStats(
      [
        tx({ date: "2026-12-02", amount: 200, categoryId: "lunch" }),
        tx({ date: "2026-12-03", amount: 100, categoryId: "food" }),
      ],
      categories,
      accounts,
      "expense",
      "TWD",
      ["2026-12"],
      "2026-12-13",
    );
    const out = excludeCategories(withChild, new Set(["lunch"]));
    expect([out.total, out.average, out.rows[0].total]).toEqual([100, 100, 100]);
  });

  it("排除後重算各期總額、合計與平均，列仍保留", () => {
    const out = excludeCategories(stats, new Set(["fun"]));
    expect(out.totals).toEqual([100, 0]);
    expect([out.total, out.average]).toEqual([100, 50]);
    expect(out.rows).toHaveLength(2);
  });
});

describe("自訂報表讀取", () => {
  it("略過壞掉的項目", () => {
    const good = compareReport();
    expect(parseCustomReports(JSON.stringify([good, { id: 1 }]))).toEqual([good]);
    expect(parseCustomReports("{")).toEqual([]);
    expect(parseCustomReports(null)).toEqual([]);
  });

  it("舊資料：沒有排除欄位、比較報表沒有呈現方式時用預設值", () => {
    const old = { ...compareReport(), display: undefined, filter: { accountIds: ["a"] } };
    expect(parseCustomReports(JSON.stringify([old]))).toEqual([
      compareReport({ filter: { ...EMPTY_FILTER, accountIds: ["a"] } }),
    ]);
  });
});

describe("預設報表", () => {
  const income = (id: string, name: string, parentId?: string): Category => ({
    id,
    name,
    kind: "income",
    parentId,
    archived: false,
    sortOrder: 0,
  });

  it("投資報表篩選投資帳戶，投資利息篩選投資分類", () => {
    const list = defaultReports(
      [
        account("broker", "investment"),
        account("cash"),
        { ...account("old", "investment"), archived: true },
      ],
      [income("default-cat-investment", "投資"), income("x", "利息", "default-cat-investment")],
    );
    expect(list.map((r) => [r.type, r.name])).toEqual([
      ["stat", "每月報表"],
      ["stat", "年度報表"],
      ["stat", "投資報表"],
      ["compare", "支出"],
      ["compare", "收入"],
      ["compare", "年支出"],
      ["compare", "年收入"],
      ["compare", "投資利息"],
    ]);
    expect(list[2].filter.accountIds).toEqual(["broker"]);
    expect(list[7].filter.categoryIds).toEqual(["default-cat-investment"]);
  });

  it("投資分類：先找預設 id，再依名稱，找不到留空", () => {
    expect(investmentCategoryIds([income("a", "投資"), income("b", "利息", "a")])).toEqual(["a"]);
    expect(investmentCategoryIds([income("a", "薪資")])).toEqual([]);
  });
});
