import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { buildCategoryBreakdown, UNCATEGORIZED_KEY } from "./categoryReport";
import { buildMonthlyOverview } from "./monthlyReport";
import {
  buildPeriodComparison,
  changePercent,
  normalizePeriod,
  periodDays,
  periodLabel,
  periodOfMonth,
  transactionsInPeriod,
  wholeMonthOf,
} from "./periodCompare";

function account(id: string, currency = "TWD"): Account {
  return { id, name: id, type: "bank", currency, initialBalance: 0, archived: false, sortOrder: 0 };
}

function category(id: string, kind: Category["kind"], sortOrder: number, parentId?: string) {
  return { id, name: id, kind, sortOrder, parentId, archived: false } satisfies Category;
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${seq}`, accountId: "cash", createdAt: seq, updatedAt: seq, ...fields };
}

const accounts = [account("cash"), account("bank"), account("usd", "USD")];
const categories = [
  category("food", "expense", 0),
  category("breakfast", "expense", 0, "food"),
  category("dinner", "expense", 1, "food"),
  category("transport", "expense", 1),
  category("travel", "expense", 2),
  category("salary", "income", 0),
];

const all = [
  // 2025-12（跨年的比較對象）
  tx({ type: "expense", amount: 1000, categoryId: "food", date: "2025-12-03" }),
  tx({ type: "expense", amount: 500, categoryId: "transport", date: "2025-12-04" }),
  tx({ type: "expense", amount: 9000, categoryId: "travel", date: "2025-12-24" }),
  tx({ type: "income", amount: 40000, categoryId: "salary", date: "2025-12-05" }),
  // 2026-11
  tx({ type: "expense", amount: 300, categoryId: "breakfast", date: "2026-11-02" }),
  tx({ type: "expense", amount: 700, categoryId: "dinner", date: "2026-11-02" }),
  tx({ type: "expense", amount: 200, categoryId: "food", date: "2026-11-03" }),
  tx({ type: "expense", amount: 800, categoryId: "transport", date: "2026-11-20" }),
  tx({ type: "expense", amount: 400, date: "2026-11-21" }), // 未分類
  tx({ type: "transfer", amount: 5000, toAccountId: "bank", date: "2026-11-22" }),
  tx({
    type: "expense",
    amount: 100,
    baseAmount: 3100,
    accountId: "usd",
    categoryId: "food",
    date: "2026-11-25",
  }),
  tx({ type: "expense", amount: 100, accountId: "usd", categoryId: "food", date: "2026-11-26" }), // 缺匯率
  tx({ type: "income", amount: 42000, categoryId: "salary", date: "2026-11-05" }),
];

const dec = periodOfMonth("2025-12");
const nov = periodOfMonth("2026-11");

function compare(a: typeof dec, b: typeof dec, kind: Category["kind"] = "expense") {
  return buildPeriodComparison(
    transactionsInPeriod(all, a),
    transactionsInPeriod(all, b),
    categories,
    accounts,
    kind,
    "TWD",
  );
}

describe("期間工具", () => {
  it("起訖顛倒時對調；天數含頭含尾", () => {
    expect(normalizePeriod({ from: "2026-11-30", to: "2026-11-01" })).toEqual(nov);
    expect(periodDays(nov)).toBe(30);
    expect(periodDays({ from: "2028-02-01", to: "2028-02-29" })).toBe(29);
  });

  it("整月判斷與標題", () => {
    expect(wholeMonthOf(nov)).toBe("2026-11");
    expect(wholeMonthOf({ from: "2026-11-01", to: "2026-11-29" })).toBeNull();
    expect(periodLabel(nov)).toBe("2026/11");
    expect(periodLabel({ from: "2026-11-05", to: "2026-12-04" })).toBe("2026/11/5–12/4");
    expect(periodLabel({ from: "2025-12-20", to: "2026-01-05" })).toBe("2025/12/20–2026/1/5");
    expect(periodLabel({ from: "2026-11-05", to: "2026-11-05" })).toBe("2026/11/5");
  });

  it("changePercent：A 為 0 時沒有百分比", () => {
    expect(changePercent(1000, 1500)).toBe(50);
    expect(changePercent(1000, 0)).toBe(-100);
    expect(changePercent(0, 500)).toBeNull();
    expect(changePercent(3, 4)).toBe(33.3);
  });
});

describe("buildPeriodComparison", () => {
  it("可比較任兩個期間（跨年、不相鄰）；增減 = B − A，依幅度排序", () => {
    const c = compare(dec, nov);
    expect(c.total).toEqual({ a: 10500, b: 5500, diff: -5000, changePercent: -47.6 });
    expect(c.rows.map((r) => [r.key, r.a, r.b, r.diff])).toEqual([
      ["travel", 9000, 0, -9000],
      ["food", 1000, 4300, 3300],
      [UNCATEGORIZED_KEY, 0, 400, 400],
      ["transport", 500, 800, 300],
    ]);
  });

  it("只在一邊出現的分類：另一邊記 0；A 沒有時百分比為 null", () => {
    const c = compare(dec, nov);
    const travel = c.rows.find((r) => r.key === "travel");
    expect(travel).toMatchObject({ a: 9000, b: 0, changePercent: -100 });
    const uncategorized = c.rows.find((r) => r.key === UNCATEGORIZED_KEY);
    expect(uncategorized).toMatchObject({ a: 0, b: 400, changePercent: null });
  });

  it("交換 A、B：增減正負相反", () => {
    const forward = compare(dec, nov);
    const backward = compare(nov, dec);
    expect(backward.total.diff).toBe(-forward.total.diff);
    for (const row of forward.rows) {
      expect(backward.rows.find((r) => r.key === row.key)?.diff).toBe(-row.diff);
    }
  });

  it("子分類併入主分類，跟 R02 一致；只有一邊有子分類時另一邊整筆算「未細分」", () => {
    const c = compare(dec, nov);
    const food = c.rows.find((r) => r.key === "food")!;
    // 11 月：早餐 300、晚餐 700、主分類本身 200 + 外幣換算 3100
    expect(food.children.map((r) => [r.key, r.a, r.b])).toEqual([
      ["food:direct", 1000, 3300],
      ["dinner", 0, 700],
      ["breakfast", 0, 300],
    ]);
    expect(food.children.reduce((s, r) => s + r.b, 0)).toBe(food.b);
    expect(food.children.reduce((s, r) => s + r.a, 0)).toBe(food.a);
    // 兩邊都沒有子分類交易的主分類不展開
    expect(c.rows.find((r) => r.key === "transport")?.children).toEqual([]);

    // 各邊主分類金額 = R02 分類圓餅的金額
    const pie = buildCategoryBreakdown(
      transactionsInPeriod(all, nov),
      categories,
      accounts,
      "expense",
      "TWD",
    );
    for (const slice of pie.slices) {
      expect(c.rows.find((r) => r.key === slice.key)?.b).toBe(slice.amount);
    }
  });

  it("轉帳不計入；缺匯率各邊分開回報；整月的合計等於 R01", () => {
    const c = compare(dec, nov);
    expect(c.b.missingRateCount).toBe(1);
    expect(c.a.missingRateCount).toBe(0);
    const r01 = buildMonthlyOverview(
      "2026-11",
      transactionsInPeriod(all, nov),
      accounts,
      "TWD",
      "2026-12-13",
    );
    expect(c.b.total).toBe(r01.summary.expense);
    expect(compare(dec, nov, "income").total).toMatchObject({ a: 40000, b: 42000, diff: 2000 });
  });

  it("自訂日期區間、長短不同、重疊的期間也能比", () => {
    const c = compare(
      { from: "2026-11-01", to: "2026-11-02" },
      { from: "2026-11-02", to: "2026-11-30" },
    );
    expect(c.total).toMatchObject({ a: 1000, b: 5500 });
    const same = compare(nov, nov);
    expect(same.total.diff).toBe(0);
    expect(same.rows.every((r) => r.diff === 0)).toBe(true);
  });

  it("兩個期間都沒有交易：沒有列、合計 0", () => {
    const c = compare(periodOfMonth("2020-01"), periodOfMonth("2020-02"));
    expect(c.rows).toEqual([]);
    expect(c.total).toEqual({ a: 0, b: 0, diff: 0, changePercent: null });
  });
});
