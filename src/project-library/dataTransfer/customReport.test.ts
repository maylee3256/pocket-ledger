import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  BUILTIN_REPORTS,
  buildOverview,
  buildPeriodStats,
  comparePeriods,
  EMPTY_FILTER,
  filterReportTransactions,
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
  filter: EMPTY_FILTER,
  ...patch,
});

describe("報表期間", () => {
  const report = BUILTIN_REPORTS[1] as StatReport;

  it("年度報表取整年，自訂起訖顛倒時對調", () => {
    expect(statRange(report, "2026-05")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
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

  it("借還款合成一列，不算進結餘", () => {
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
      ["transfer", 1],
      ["debt", 4],
    ]);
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

describe("自訂報表讀取", () => {
  it("略過壞掉的項目", () => {
    const good = compareReport();
    expect(parseCustomReports(JSON.stringify([good, { id: 1 }]))).toEqual([good]);
    expect(parseCustomReports("{")).toEqual([]);
    expect(parseCustomReports(null)).toEqual([]);
  });
});
