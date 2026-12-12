import { describe, expect, it } from "vitest";
import type { Account, Budget, Category, Transaction } from "../interface/ledger";
import {
  budgetAlertKey,
  budgetAlerts,
  budgetCarryOver,
  budgetLevel,
  budgetPeriodRange,
  budgetProjectIdsWithoutPeriod,
  budgetQueryRange,
  BudgetRuleError,
  budgetScope,
  compareBudgets,
  evaluateBudget,
  evaluateBudgets,
  expandBudgetCategories,
  undismissedBudgetAlerts,
  validateBudget,
  type BudgetContext,
} from "./budgets";

const budget = (o: Partial<Budget> = {}): Budget => ({
  id: "total",
  name: "每月",
  period: "monthly",
  limit: 10000,
  ...o,
});

const tx = (o: Partial<Transaction> & Pick<Transaction, "id">): Transaction => ({
  type: "expense",
  amount: 100,
  accountId: "cash",
  categoryId: "lunch",
  date: "2026-12-10",
  createdAt: 0,
  updatedAt: 0,
  ...o,
});

const categories: Pick<Category, "id" | "parentId">[] = [
  { id: "food" },
  { id: "lunch", parentId: "food" },
  { id: "dinner", parentId: "food" },
  { id: "traffic" },
  { id: "refund" },
];

const ctx = (month = "2026-12"): BudgetContext => ({
  month,
  accountsById: new Map<string, Pick<Account, "currency">>([
    ["cash", { currency: "TWD" }],
    ["usd", { currency: "USD" }],
  ]),
  categories,
  primaryCurrency: "TWD",
});

describe("evaluateBudget：已用金額", () => {
  const txs = [
    tx({ id: "a", amount: 3000, categoryId: "lunch" }),
    tx({ id: "b", amount: 2000, categoryId: "dinner" }),
    tx({ id: "c", amount: 1500, categoryId: "traffic" }),
    tx({ id: "income", type: "income", amount: 50000, categoryId: "salary" }),
    tx({ id: "refund", type: "income", amount: 800, categoryId: "refund" }),
    tx({
      id: "transfer",
      type: "transfer",
      amount: 9999,
      toAccountId: "bank",
      categoryId: undefined,
    }),
    tx({ id: "lastMonth", amount: 7000, date: "2026-11-30" }),
    tx({ id: "nextMonth", amount: 7000, date: "2027-01-01" }),
  ];

  it("總預算：當月全部支出；收入、退款、轉帳與其他月份不計入", () => {
    expect(evaluateBudget(budget(), txs, ctx())).toMatchObject({
      spent: 6500,
      remaining: 3500,
      percent: 65,
      level: "ok",
    });
  });

  it("分類預算：選主分類含子分類", () => {
    const status = evaluateBudget(budget({ categoryIds: ["food"] }), txs, ctx());
    expect(status.spent).toBe(5000);
  });

  it("只選子分類時只算那個子分類", () => {
    expect(evaluateBudget(budget({ categoryIds: ["dinner"] }), txs, ctx()).spent).toBe(2000);
  });

  it("跨月重新計算：換到下個月就從 0 開始，上個月照自己的交易算", () => {
    expect(evaluateBudget(budget(), txs, ctx("2027-01")).spent).toBe(7000);
    expect(evaluateBudget(budget(), txs, ctx("2026-11")).spent).toBe(7000);
    expect(evaluateBudget(budget(), txs, ctx("2027-02")).spent).toBe(0);
  });

  it("月初、月底當天都算在當月", () => {
    const edge = [tx({ id: "first", date: "2026-02-01" }), tx({ id: "last", date: "2026-02-28" })];
    expect(evaluateBudget(budget(), edge, ctx("2026-02")).spent).toBe(200);
  });

  it("外幣支出用 baseAmount 換算；缺匯率不計入並回報筆數", () => {
    const status = evaluateBudget(
      budget(),
      [
        tx({ id: "usd", accountId: "usd", amount: 1099, rate: "31.5", baseAmount: 346 }),
        tx({ id: "old", accountId: "usd", amount: 500 }),
        tx({ id: "twd", amount: 100 }),
      ],
      ctx(),
    );
    expect(status).toMatchObject({ spent: 446, missingRateCount: 1 });
  });

  it("專案預算：每月只算該專案當月；整個專案不分月份", () => {
    const projectTxs = [
      tx({ id: "p1", amount: 4000, projectId: "trip", date: "2026-11-20" }),
      tx({ id: "p2", amount: 3000, projectId: "trip" }),
      tx({ id: "other", amount: 999 }),
    ];
    expect(evaluateBudget(budget({ projectId: "trip" }), projectTxs, ctx()).spent).toBe(3000);
    expect(
      evaluateBudget(budget({ projectId: "trip", period: "custom" }), projectTxs, ctx()).spent,
    ).toBe(7000);
  });

  it("每年預算算日曆年", () => {
    const yearly = budget({ period: "yearly" });
    const list = [
      tx({ id: "jan", date: "2026-01-01" }),
      tx({ id: "dec", date: "2026-12-31" }),
      tx({ id: "prev", date: "2025-12-31" }),
    ];
    expect(evaluateBudget(yearly, list, ctx("2026-06")).spent).toBe(200);
  });
});

describe("提示等級", () => {
  it.each([
    [7999, "ok"],
    [8000, "warning"],
    [10000, "warning"],
    [10001, "over"],
  ] as const)("上限 10000、已用 %i → %s", (spent, level) => {
    expect(budgetLevel(spent, 10000, 80)).toBe(level);
  });

  it("自訂門檻 50%；百分比無條件捨去且可超過 100", () => {
    const status = evaluateBudget(
      budget({ alertPercent: 50, limit: 300 }),
      [tx({ id: "a", amount: 150 })],
      ctx(),
    );
    expect(status).toMatchObject({ level: "warning", percent: 50 });
    const over = evaluateBudget(budget({ limit: 300 }), [tx({ id: "a", amount: 1000 })], ctx());
    expect(over).toMatchObject({ level: "over", percent: 333, remaining: -700 });
  });

  it("budgetAlerts：只留接近與超支，超支在前、同等級依百分比", () => {
    const statuses = evaluateBudgets(
      [
        budget({ id: "ok", name: "a", limit: 100000 }),
        budget({ id: "warn85", name: "b", limit: 1000, categoryIds: ["lunch"] }),
        budget({ id: "warn95", name: "c", limit: 900, categoryIds: ["lunch"] }),
        budget({ id: "over", name: "d", limit: 100, categoryIds: ["traffic"] }),
      ],
      [tx({ id: "l", amount: 850 }), tx({ id: "t", amount: 200, categoryId: "traffic" })],
      ctx(),
    );
    expect(budgetAlerts(statuses).map((s) => s.budget.id)).toEqual(["over", "warn95", "warn85"]);
  });
});

describe("validateBudget", () => {
  it("合法預算通過", () => {
    expect(() => validateBudget(budget())).not.toThrow();
    expect(() => validateBudget(budget({ projectId: "trip", period: "custom" }))).not.toThrow();
  });

  it.each([
    ["沒有名稱", budget({ name: "  " })],
    ["名稱太長", budget({ name: "很".repeat(21) })],
    ["上限 0", budget({ limit: 0 })],
    ["上限小數", budget({ limit: 1.5 })],
    ["整個專案但不是專案預算", budget({ period: "custom" })],
    ["空的分類", budget({ categoryIds: [] })],
    ["門檻 0", budget({ alertPercent: 0 })],
    ["門檻 101", budget({ alertPercent: 101 })],
  ])("%s 被拒絕", (_, b) => {
    expect(() => validateBudget(b)).toThrow(BudgetRuleError);
  });
});

describe("範圍與期間", () => {
  it("budgetScope", () => {
    expect(budgetScope(budget())).toBe("total");
    expect(budgetScope(budget({ categoryIds: ["food"] }))).toBe("category");
    expect(budgetScope(budget({ projectId: "trip" }))).toBe("project");
  });

  it("budgetPeriodRange：2 月月底、閏年、跨年", () => {
    expect(budgetPeriodRange(budget(), "2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(budgetPeriodRange(budget(), "2028-02")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(budgetPeriodRange(budget({ period: "yearly" }), "2026-12")).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(budgetPeriodRange(budget({ period: "custom" }), "2026-12")).toEqual({});
  });

  it("budgetQueryRange 取聯集；只有整個專案預算時回傳 null", () => {
    expect(budgetQueryRange([budget()], "2026-12")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(budgetQueryRange([budget(), budget({ period: "yearly" })], "2026-12")).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(budgetQueryRange([budget({ period: "custom", projectId: "p" })], "2026-12")).toBeNull();
    expect(
      budgetProjectIdsWithoutPeriod([
        budget({ period: "custom", projectId: "p" }),
        budget({ id: "2", period: "custom", projectId: "p" }),
        budget({ projectId: "q" }),
      ]),
    ).toEqual(["p"]);
  });

  it("expandBudgetCategories：主分類展開子分類；總預算不限分類", () => {
    expect([...expandBudgetCategories(budget({ categoryIds: ["food"] }), categories)!]).toEqual([
      "food",
      "lunch",
      "dinner",
    ]);
    expect(expandBudgetCategories(budget(), categories)).toBeUndefined();
  });

  it("compareBudgets：總預算、分類、專案", () => {
    const list = [
      budget({ id: "p", name: "a", projectId: "trip" }),
      budget({ id: "c", name: "b", categoryIds: ["food"] }),
      budget({ id: "t", name: "c" }),
    ];
    expect(list.sort(compareBudgets).map((b) => b.id)).toEqual(["t", "c", "p"]);
  });
});

describe("首頁提示的「知道了」", () => {
  it("同一個預算、同月份、同等級才算已讀；升級成超支或換月會再提示", () => {
    const warn = evaluateBudget(budget({ limit: 1000 }), [tx({ id: "a", amount: 900 })], ctx());
    const dismissed = new Set([budgetAlertKey(warn, "2026-12")]);
    expect(undismissedBudgetAlerts([warn], "2026-12", dismissed)).toEqual([]);
    expect(undismissedBudgetAlerts([warn], "2027-01", dismissed)).toEqual([warn]);
    const over = evaluateBudget(budget({ limit: 1000 }), [tx({ id: "a", amount: 1100 })], ctx());
    expect(undismissedBudgetAlerts([over], "2026-12", dismissed)).toEqual([over]);
  });
});

describe("X06 結轉：連續三個月", () => {
  // 每月 10,000，從 1 月開始結轉
  const rolling = budget({ rolloverSince: "2026-01" });
  const txs = [
    tx({ id: "jan", amount: 7000, date: "2026-01-20" }), // 1 月剩 3,000
    tx({ id: "feb1", amount: 9000, date: "2026-02-03" }),
    tx({ id: "feb2", amount: 6000, date: "2026-02-28" }), // 2 月用 15,000，可用 13,000 → 超支 2,000
    tx({ id: "mar", amount: 9000, date: "2026-03-10" }), // 3 月可用 8,000 → 超支 1,000
    tx({ id: "dec-prev", amount: 99999, date: "2025-12-31" }), // 起始月之前，不算
    tx({ id: "income", type: "income", amount: 50000, date: "2026-01-05" }), // 收入不算
  ];

  it("1 月是起始月：沒有結轉，可用額度就是上限", () => {
    const s = evaluateBudget(rolling, txs, ctx("2026-01"));
    expect(s).toMatchObject({ spent: 7000, carryOver: 0, available: 10000, remaining: 3000 });
    expect(s.level).toBe("ok");
  });

  it("2 月：上月剩餘帶入（+3,000），用 15,000 超支 2,000", () => {
    const s = evaluateBudget(rolling, txs, ctx("2026-02"));
    expect(s).toMatchObject({
      spent: 15000,
      carryOver: 3000,
      available: 13000,
      remaining: -2000,
      percent: 115,
      level: "over",
    });
  });

  it("3 月：上月超支扣減（−2,000），可用 8,000，用 9,000 超支 1,000", () => {
    const s = evaluateBudget(rolling, txs, ctx("2026-03"));
    expect(s).toMatchObject({
      spent: 9000,
      carryOver: -2000,
      available: 8000,
      remaining: -1000,
      level: "over",
    });
    // 4 月沒有支出：帶入 −1,000
    expect(budgetCarryOver(rolling, txs, ctx("2026-04"))).toBe(-1000);
  });

  it("跨月重新計算：改了 1 月的交易，2、3 月的結轉一起變", () => {
    const edited = txs.map((t) => (t.id === "jan" ? { ...t, amount: 4000 } : t));
    expect(evaluateBudget(rolling, edited, ctx("2026-02"))).toMatchObject({
      carryOver: 6000,
      available: 16000,
      remaining: 1000,
      level: "warning",
    });
    expect(evaluateBudget(rolling, edited, ctx("2026-03"))).toMatchObject({
      carryOver: 1000,
      available: 11000,
      remaining: 2000,
    });
    // 刪掉 2 月的一筆，3 月的結轉也跟著回升
    const deleted = txs.filter((t) => t.id !== "feb2");
    expect(budgetCarryOver(rolling, deleted, ctx("2026-03"))).toBe(4000);
  });

  it("沒開結轉（含舊預算）每月各自計算；起始月之前的月份也不結轉", () => {
    const plain = budget();
    expect(evaluateBudget(plain, txs, ctx("2026-03"))).toMatchObject({
      carryOver: 0,
      available: 10000,
      remaining: 1000,
    });
    expect(budgetCarryOver(rolling, txs, ctx("2025-12"))).toBe(0);
  });

  it("超支扣到額度 ≤ 0：任何支出都算超支，百分比 100", () => {
    const b = budget({ rolloverSince: "2026-01" });
    const s = evaluateBudget(
      b,
      [tx({ id: "big", amount: 25000, date: "2026-01-02" })],
      ctx("2026-02"),
    );
    expect(s).toMatchObject({
      carryOver: -15000,
      available: -5000,
      remaining: -5000,
      percent: 100,
    });
    expect(s.level).toBe("over");
  });

  it("分類預算的結轉只算範圍內的支出", () => {
    const food = budget({ id: "food", categoryIds: ["food"], rolloverSince: "2026-01" });
    const list = [
      tx({ id: "l", amount: 2000, categoryId: "lunch", date: "2026-01-02" }),
      tx({ id: "t", amount: 5000, categoryId: "traffic", date: "2026-01-03" }),
    ];
    expect(budgetCarryOver(food, list, ctx("2026-02"))).toBe(8000);
  });

  it("讀交易的期間從結轉起始月開始", () => {
    expect(budgetQueryRange([rolling], "2026-03")).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
    });
    expect(budgetQueryRange([rolling], "2026-01")).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
    });
  });

  it("驗證：只能用在每月預算、月份格式要正確", () => {
    expect(() => validateBudget(budget({ rolloverSince: "2026-01" }))).not.toThrow();
    expect(() => validateBudget(budget({ period: "yearly", rolloverSince: "2026-01" }))).toThrow(
      BudgetRuleError,
    );
    expect(() => validateBudget(budget({ rolloverSince: "2026-13" }))).toThrow(/結轉/);
  });
});
