import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { projectCategoryBreakdown, projectTimeline } from "./projectReport";
import { summarizeProject } from "./projects";

const accounts: Account[] = [
  {
    id: "twd",
    name: "現金",
    type: "cash",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
  },
  {
    id: "jpy",
    name: "日圓",
    type: "cash",
    currency: "JPY",
    initialBalance: 0,
    archived: false,
    sortOrder: 1,
  },
];
const accountsById = new Map(accounts.map((a) => [a.id, a]));

const categories: Category[] = [
  { id: "food", name: "餐飲", kind: "expense", archived: false, sortOrder: 0 },
  { id: "lunch", name: "午餐", kind: "expense", parentId: "food", archived: false, sortOrder: 0 },
  { id: "traffic", name: "交通", kind: "expense", archived: true, sortOrder: 1 },
  { id: "refund", name: "退款", kind: "income", archived: false, sortOrder: 0 },
];

let seq = 0;
function tx(
  type: Transaction["type"],
  amount: number,
  date: string,
  extra: Partial<Transaction> = {},
): Transaction {
  seq++;
  return {
    id: `t${seq}`,
    type,
    amount,
    accountId: "twd",
    projectId: "trip",
    date,
    createdAt: seq,
    updatedAt: seq,
    ...extra,
  };
}

const transactions: Transaction[] = [
  tx("expense", 300, "2026-10-02", { categoryId: "lunch" }),
  tx("expense", 200, "2026-10-02", { categoryId: "food" }),
  tx("expense", 1_200, "2026-10-04", { categoryId: "traffic" }),
  tx("expense", 80, "2026-10-05"),
  // 外幣：有 baseAmount 的計入，沒有的缺匯率
  tx("expense", 5_000, "2026-10-05", {
    accountId: "jpy",
    categoryId: "food",
    rate: "0.21",
    baseAmount: 1_050,
  }),
  tx("expense", 3_000, "2026-10-05", { accountId: "jpy", categoryId: "food" }),
  tx("income", 500, "2026-10-03", { categoryId: "refund" }),
  // 轉帳不計入
  tx("transfer", 9_999, "2026-10-03", { toAccountId: "jpy", toAmount: 40_000 }),
  // 別的專案、沒有專案的都不算
  tx("expense", 7_777, "2026-10-03", { projectId: "other", categoryId: "food" }),
  tx("expense", 6_666, "2026-10-03", { projectId: undefined, categoryId: "food" }),
];

const summary = summarizeProject("trip", transactions, { accountsById, primaryCurrency: "TWD" });

describe("projectCategoryBreakdown", () => {
  const breakdown = projectCategoryBreakdown("trip", transactions, categories, accounts, "TWD");

  it("分類加總 = 專案總支出，缺匯率筆數一致", () => {
    expect(summary.expense).toBe(2_830);
    expect(breakdown.total).toBe(summary.expense);
    expect(breakdown.slices.reduce((s, c) => s + c.amount, 0)).toBe(summary.expense);
    expect(breakdown.missingRateCount).toBe(summary.missingRateCount);
  });

  it("子分類併入主分類、封存分類照算、沒分類歸未分類", () => {
    expect(breakdown.slices.map((s) => [s.name, s.amount])).toEqual([
      ["餐飲", 1_550],
      ["交通", 1_200],
      ["未分類", 80],
    ]);
    const food = breakdown.slices[0];
    expect(food.children.map((c) => [c.name, c.amount])).toEqual([
      ["未細分", 1_250],
      ["午餐", 300],
    ]);
  });
});

describe("projectTimeline", () => {
  it("跨 31 天內逐日，中間沒交易的日補 0；加總 = 專案總支出與總收入", () => {
    const timeline = projectTimeline("trip", transactions, accountsById, "TWD");
    expect(timeline.unit).toBe("day");
    expect(timeline.buckets.map((b) => [b.key, b.expense, b.income])).toEqual([
      ["2026-10-02", 500, 0],
      ["2026-10-03", 0, 500],
      ["2026-10-04", 1_200, 0],
      ["2026-10-05", 1_130, 0],
    ]);
    expect(timeline.expense).toBe(summary.expense);
    expect(timeline.income).toBe(summary.income);
    expect(timeline.buckets.reduce((s, b) => s + b.expense, 0)).toBe(summary.expense);
    expect(timeline.missingRateCount).toBe(summary.missingRateCount);
  });

  it("超過上限天數改逐月，跨年正確、空月補 0", () => {
    const long = [
      tx("expense", 1_000, "2025-11-30"),
      tx("expense", 2_000, "2026-01-01"),
      tx("expense", 500, "2026-01-31"),
    ];
    const timeline = projectTimeline("trip", long, accountsById, "TWD");
    expect(timeline.unit).toBe("month");
    expect(timeline.buckets).toEqual([
      { key: "2025-11", from: "2025-11-01", to: "2025-11-30", expense: 1_000, income: 0 },
      { key: "2025-12", from: "2025-12-01", to: "2025-12-31", expense: 0, income: 0 },
      { key: "2026-01", from: "2026-01-01", to: "2026-01-31", expense: 2_500, income: 0 },
    ]);
    expect(timeline.expense).toBe(
      summarizeProject("trip", long, { accountsById, primaryCurrency: "TWD" }).expense,
    );
  });

  it("剛好 31 天仍逐日；沒有交易回空", () => {
    const month = [tx("expense", 1, "2026-01-01"), tx("expense", 1, "2026-01-31")];
    const timeline = projectTimeline("trip", month, accountsById, "TWD");
    expect(timeline.unit).toBe("day");
    expect(timeline.buckets).toHaveLength(31);
    expect(projectTimeline("none", transactions, accountsById, "TWD").buckets).toEqual([]);
  });
});

describe("projectCategoryBreakdown 子分類下鑽（R05）", () => {
  const cats: Category[] = [
    ...categories,
    {
      id: "dinner",
      name: "晚餐",
      kind: "expense",
      parentId: "food",
      archived: false,
      sortOrder: 1,
    },
  ];
  const txs: Transaction[] = [
    tx("expense", 300, "2026-10-02", { categoryId: "lunch" }),
    tx("expense", 450, "2026-10-02", { categoryId: "dinner" }),
    tx("expense", 200, "2026-10-03", { categoryId: "food" }),
    tx("expense", 1_200, "2026-10-04", { categoryId: "traffic" }),
    tx("expense", 80, "2026-10-05"),
    tx("expense", 999, "2026-10-05", { projectId: "other" }),
  ];

  it("每個主分類的子分類（含未細分）加總等於主分類，主分類加總等於專案總支出", () => {
    const b = projectCategoryBreakdown("trip", txs, cats, accounts, "TWD");
    const food = b.slices.find((s) => s.key === "food")!;
    expect(food.amount).toBe(950);
    expect(food.children.map((c) => c.name)).toEqual(["晚餐", "午餐", "未細分"]);
    expect(food.children.reduce((n, c) => n + c.amount, 0)).toBe(food.amount);
    for (const s of b.slices) {
      if (s.children.length > 0) {
        expect(s.children.reduce((n, c) => n + c.amount, 0)).toBe(s.amount);
      }
    }
    const summary = summarizeProject("trip", txs, { accountsById, primaryCurrency: "TWD" });
    expect(b.slices.reduce((n, s) => n + s.amount, 0)).toBe(b.total);
    expect(b.total).toBe(summary.expense);
  });
});
