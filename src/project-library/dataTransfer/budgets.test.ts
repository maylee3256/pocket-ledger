import { describe, expect, it } from "vitest";
import type { Account, Budget, Category, Transaction } from "../interface/ledger";
import {
  budgetAlertKey,
  budgetAlerts,
  budgetCarryOver,
  budgetLevel,
  budgetLineLabel,
  budgetLineLabelText,
  budgetLines,
  budgetQueryRange,
  BudgetRuleError,
  budgetTotalLimit,
  compareBudgets,
  evaluateBudget,
  evaluateBudgets,
  subcategoryOverflow,
  undismissedBudgetAlerts,
  validateBudget,
  type BudgetContext,
  type BudgetLineStatus,
} from "./budgets";

/** 預設：餐飲 6,000 + 交通 4,000，總額（分類加總）10,000 */
const budget = (o: Partial<Budget> = {}): Budget => ({
  id: "plan",
  name: "每月",
  categoryLimits: [
    { categoryId: "food", limit: 6000 },
    { categoryId: "traffic", limit: 4000 },
  ],
  ...o,
});

/** 指定分類金額的方案 */
const categoryPlan = (limits: Record<string, number>, o: Partial<Budget> = {}): Budget =>
  budget({
    categoryLimits: Object.entries(limits).map(([categoryId, limit]) => ({ categoryId, limit })),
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
  { id: "other" },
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

/** 方案某一行的狀態 */
function line(
  b: Budget,
  txs: readonly Transaction[],
  c: BudgetContext,
  key = "total",
): BudgetLineStatus {
  const found = evaluateBudget(b, txs, c).lines.find((l) => l.line.key === key);
  if (!found) throw new Error(`沒有 ${key} 這一行`);
  return found;
}

describe("evaluateBudget：已用金額", () => {
  const txs = [
    tx({ id: "a", amount: 3000, categoryId: "lunch" }),
    tx({ id: "b", amount: 2000, categoryId: "dinner" }),
    tx({ id: "c", amount: 1500, categoryId: "traffic" }),
    tx({ id: "unmanaged", amount: 900, categoryId: "other" }),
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

  it("總額：有填金額的分類的當月支出；沒填金額的分類、收入、退款、轉帳與其他月份不計入", () => {
    expect(line(budget(), txs, ctx())).toMatchObject({
      spent: 6500,
      available: 10000,
      remaining: 3500,
      percent: 65,
      level: "ok",
    });
  });

  it("主分類含子分類；主分類與子分類都填時各自檢查", () => {
    const plan = categoryPlan({ food: 8000, lunch: 2500 });
    expect(line(plan, txs, ctx(), "food")).toMatchObject({ spent: 5000, level: "ok" });
    expect(line(plan, txs, ctx(), "lunch")).toMatchObject({ spent: 3000, level: "over" });
  });

  it("只填子分類時只算那個子分類；沒填的分類沒有行", () => {
    const status = evaluateBudget(categoryPlan({ dinner: 3000 }), txs, ctx());
    expect(status.lines.map((l) => [l.line.key, l.spent])).toEqual([["dinner", 2000]]);
  });

  it("跨月重新計算：換到下個月就從 0 開始，上個月照自己的交易算", () => {
    expect(line(budget(), txs, ctx("2027-01")).spent).toBe(7000);
    expect(line(budget(), txs, ctx("2026-11")).spent).toBe(7000);
    expect(line(budget(), txs, ctx("2027-02")).spent).toBe(0);
  });

  it("月初、月底當天都算在當月", () => {
    const edge = [tx({ id: "first", date: "2026-02-01" }), tx({ id: "last", date: "2026-02-28" })];
    expect(line(budget(), edge, ctx("2026-02")).spent).toBe(200);
  });

  it("外幣支出用 baseAmount 換算；缺匯率不計入並回報筆數", () => {
    const status = line(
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
});

describe("budgetLines", () => {
  it("分類依 categories 的順序；主分類展開子分類", () => {
    const lines = budgetLines(categoryPlan({ traffic: 1, lunch: 2, food: 3 }), categories);
    expect(lines.map((l) => l.key)).toEqual(["food", "lunch", "traffic"]);
    expect([...lines[0].categoryIds]).toEqual(["food", "lunch", "dinner"]);
    expect([...lines[1].categoryIds]).toEqual(["lunch"]);
  });

  it("已刪除的分類排在最後，只算那個 id", () => {
    const lines = budgetLines(categoryPlan({ gone: 1, traffic: 1 }), categories);
    expect(lines.map((l) => l.key)).toEqual(["traffic", "gone"]);
  });
});

describe("總額＝分類加總", () => {
  it("只加頂層分類：主分類有填時子分類不重複加；主分類沒填的子分類各自加", () => {
    const plan = categoryPlan({ food: 5000, lunch: 3000, traffic: 1000 });
    expect(budgetTotalLimit(plan, categories)).toBe(6000);
    expect(budgetTotalLimit(categoryPlan({ lunch: 3000, dinner: 2000 }), categories)).toBe(5000);
    const txs = [
      tx({ id: "l", amount: 3500 }),
      tx({ id: "t", amount: 500, categoryId: "traffic" }),
    ];
    expect(line(plan, txs, ctx())).toMatchObject({ spent: 4000, available: 6000, percent: 66 });
  });

  it("頂層分類只有一個時沒有總額行（等於那一行）", () => {
    const keys = (b: Budget) => evaluateBudget(b, [], ctx()).lines.map((l) => l.line.key);
    expect(keys(categoryPlan({ food: 5000, lunch: 3000 }))).toEqual(["food", "lunch"]);
    expect(keys(categoryPlan({ food: 5000, traffic: 1 }))).toEqual(["total", "food", "traffic"]);
  });

  it("總額的結轉、缺匯率筆數是頂層分類行的加總", () => {
    const plan = budget({
      categoryLimits: [
        { categoryId: "food", limit: 1000, rolloverSince: "2026-11" },
        { categoryId: "traffic", limit: 500 },
      ],
    });
    const txs = [
      tx({ id: "nov", amount: 400, date: "2026-11-05" }),
      tx({ id: "usd", accountId: "usd", amount: 10, categoryId: "traffic" }),
      tx({ id: "dec", amount: 300 }),
    ];
    expect(line(plan, txs, ctx())).toMatchObject({
      spent: 300,
      carryOver: 600,
      available: 2100,
      missingRateCount: 1,
    });
    expect(line(plan, txs, ctx()).line.limit).toBe(1500);
  });
});

describe("subcategoryOverflow", () => {
  it("子分類加總超過主分類時列出；沒超過或沒填主分類時不列", () => {
    expect(
      subcategoryOverflow(categoryPlan({ food: 5000, lunch: 3000, dinner: 2500 }), categories),
    ).toEqual([{ categoryId: "food", limit: 5000, childrenTotal: 5500 }]);
    expect(
      subcategoryOverflow(categoryPlan({ food: 5000, lunch: 3000, dinner: 2000 }), categories),
    ).toEqual([]);
    expect(subcategoryOverflow(categoryPlan({ lunch: 3000 }), categories)).toEqual([]);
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

  it("自訂門檻 50%（方案內每一行都用）；百分比無條件捨去且可超過 100", () => {
    const plan = categoryPlan({ lunch: 280, traffic: 20 }, { alertPercent: 50 });
    const txs = [tx({ id: "a", amount: 150 })];
    expect(line(plan, txs, ctx())).toMatchObject({ level: "warning", percent: 50 });
    expect(line(plan, txs, ctx(), "lunch")).toMatchObject({ level: "warning", percent: 53 });
    const over = line(
      categoryPlan({ food: 200, traffic: 100 }),
      [tx({ id: "a", amount: 1000 })],
      ctx(),
    );
    expect(over).toMatchObject({ level: "over", percent: 333, remaining: -700 });
  });

  it("關閉門檻提醒的行：不會是接近上限，超支仍是超支；其他行照門檻", () => {
    expect(budgetLevel(9999, 10000, null)).toBe("ok");
    expect(budgetLevel(10000, 10000, null)).toBe("ok");
    expect(budgetLevel(10001, 10000, null)).toBe("over");
    const plan = budget({
      totalAlertOff: true,
      categoryLimits: [
        { categoryId: "lunch", limit: 900, alertOff: true },
        { categoryId: "traffic", limit: 100, alertOff: true },
        { categoryId: "food", limit: 1000 },
      ],
    });
    const txs = [tx({ id: "l", amount: 850 }), tx({ id: "t", amount: 150, categoryId: "traffic" })];
    expect(line(plan, txs, ctx())).toMatchObject({ level: "ok", percent: 90 });
    expect(line(plan, txs, ctx(), "lunch")).toMatchObject({ level: "ok", percent: 94 });
    expect(line(plan, txs, ctx(), "traffic")).toMatchObject({ level: "over" });
    expect(line(plan, txs, ctx(), "food")).toMatchObject({ level: "warning" });
    expect(
      budgetAlerts(evaluateBudgets([plan], txs, ctx())).map((a) => `${a.line.key}:${a.level}`),
    ).toEqual(["traffic:over", "food:warning"]);
  });

  it("budgetAlerts：攤平所有方案的行，只留接近與超支，超支在前、同等級依百分比", () => {
    const statuses = evaluateBudgets(
      [
        categoryPlan({ food: 50000, traffic: 50000 }, { id: "big", name: "a" }),
        categoryPlan({ lunch: 1000, traffic: 100 }, { id: "p1", name: "b" }),
        categoryPlan({ lunch: 900 }, { id: "p2", name: "c" }),
      ],
      [tx({ id: "l", amount: 850 }), tx({ id: "t", amount: 200, categoryId: "traffic" })],
      ctx(),
    );
    expect(budgetAlerts(statuses).map((a) => `${a.budget.id}:${a.line.key}`)).toEqual([
      "p1:traffic",
      "p1:total",
      "p2:lunch",
      "p1:lunch",
    ]);
  });
});

describe("validateBudget", () => {
  it("合法方案通過：一個或多個分類", () => {
    expect(() => validateBudget(budget())).not.toThrow();
    expect(() => validateBudget(categoryPlan({ food: 1 }))).not.toThrow();
  });

  it.each([
    ["沒有名稱", budget({ name: "  " })],
    ["名稱太長", budget({ name: "很".repeat(21) })],
    ["沒填任何分類", categoryPlan({})],
    ["分類金額 0", categoryPlan({ food: 0 })],
    [
      "同一個分類填兩次",
      budget({
        categoryLimits: [
          { categoryId: "food", limit: 1 },
          { categoryId: "food", limit: 2 },
        ],
      }),
    ],
    ["門檻 0", budget({ alertPercent: 0 })],
    ["門檻 101", budget({ alertPercent: 101 })],
    [
      "分類結轉月份格式錯",
      categoryPlan(
        {},
        { categoryLimits: [{ categoryId: "food", limit: 1, rolloverSince: "2026-13" }] },
      ),
    ],
    ["總額提醒設定格式錯", budget({ totalAlertOff: false as unknown as true })],
    [
      "分類提醒設定格式錯",
      categoryPlan(
        {},
        { categoryLimits: [{ categoryId: "food", limit: 1, alertOff: 1 as unknown as true }] },
      ),
    ],
  ])("%s 被拒絕", (_, b) => {
    expect(() => validateBudget(b)).toThrow(BudgetRuleError);
  });
});

describe("期間與排序", () => {
  it("budgetQueryRange：本月；沒有方案回傳 null", () => {
    expect(budgetQueryRange([budget()], "2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(budgetQueryRange([budget()], "2028-02")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(budgetQueryRange([], "2026-12")).toBeNull();
  });

  it("compareBudgets：依名稱", () => {
    const list = [budget({ id: "2", name: "旅行" }), budget({ id: "1", name: "日常" })];
    expect(list.sort(compareBudgets).map((b) => b.name)).toEqual(
      ["旅行", "日常"].sort((a, b) => a.localeCompare(b, "zh-Hant")),
    );
  });
});

describe("首頁提示的「知道了」", () => {
  it("同一個方案、同一行、同月份、同等級才算已讀；升級成超支、換月或別的行會再提示", () => {
    // 總額 1,100；午餐 900 → 午餐 90%、總額 81%，都是接近上限
    const plan = categoryPlan({ lunch: 1000, traffic: 100 });
    const [warnLunch, warnTotal] = budgetAlerts([
      evaluateBudget(plan, [tx({ id: "a", amount: 900 })], ctx()),
    ]);
    expect(warnTotal.line.key).toBe("total");
    const dismissed = new Set([budgetAlertKey(warnTotal, "2026-12")]);
    expect(undismissedBudgetAlerts([warnTotal, warnLunch], "2026-12", dismissed)).toEqual([
      warnLunch,
    ]);
    expect(undismissedBudgetAlerts([warnTotal], "2027-01", dismissed)).toEqual([warnTotal]);
    const over = budgetAlerts([evaluateBudget(plan, [tx({ id: "a", amount: 1200 })], ctx())]).find(
      (a) => a.line.key === "total",
    )!;
    expect(over.level).toBe("over");
    expect(undismissedBudgetAlerts([over], "2026-12", dismissed)).toEqual([over]);
  });
});

describe("X06 結轉：連續三個月", () => {
  // 餐飲每月 10,000，從 1 月開始結轉（交易預設是午餐，屬於餐飲）
  const rollingFood = (rolloverSince = "2026-01") =>
    categoryPlan({}, { categoryLimits: [{ categoryId: "food", limit: 10000, rolloverSince }] });
  const rolling = rollingFood();
  const foodLine = budgetLines(rolling, categories)[0];
  const txs = [
    tx({ id: "jan", amount: 7000, date: "2026-01-20" }), // 1 月剩 3,000
    tx({ id: "feb1", amount: 9000, date: "2026-02-03" }),
    tx({ id: "feb2", amount: 6000, date: "2026-02-28" }), // 2 月用 15,000，可用 13,000 → 超支 2,000
    tx({ id: "mar", amount: 9000, date: "2026-03-10" }), // 3 月可用 8,000 → 超支 1,000
    tx({ id: "dec-prev", amount: 99999, date: "2025-12-31" }), // 起始月之前，不算
    tx({ id: "income", type: "income", amount: 50000, date: "2026-01-05" }), // 收入不算
  ];

  it("1 月是起始月：沒有結轉，可用額度就是上限", () => {
    const s = line(rolling, txs, ctx("2026-01"), "food");
    expect(s).toMatchObject({ spent: 7000, carryOver: 0, available: 10000, remaining: 3000 });
    expect(s.level).toBe("ok");
  });

  it("2 月：上月剩餘帶入（+3,000），用 15,000 超支 2,000", () => {
    expect(line(rolling, txs, ctx("2026-02"), "food")).toMatchObject({
      spent: 15000,
      carryOver: 3000,
      available: 13000,
      remaining: -2000,
      percent: 115,
      level: "over",
    });
  });

  it("3 月：上月超支扣減（−2,000），可用 8,000，用 9,000 超支 1,000", () => {
    expect(line(rolling, txs, ctx("2026-03"), "food")).toMatchObject({
      spent: 9000,
      carryOver: -2000,
      available: 8000,
      remaining: -1000,
      level: "over",
    });
    // 4 月沒有支出：帶入 −1,000
    expect(budgetCarryOver(foodLine, txs, ctx("2026-04"))).toBe(-1000);
  });

  it("跨月重新計算：改了 1 月的交易，2、3 月的結轉一起變", () => {
    const edited = txs.map((t) => (t.id === "jan" ? { ...t, amount: 4000 } : t));
    expect(line(rolling, edited, ctx("2026-02"), "food")).toMatchObject({
      carryOver: 6000,
      available: 16000,
      remaining: 1000,
      level: "warning",
    });
    expect(line(rolling, edited, ctx("2026-03"), "food")).toMatchObject({
      carryOver: 1000,
      available: 11000,
      remaining: 2000,
    });
    // 刪掉 2 月的一筆，3 月的結轉也跟著回升
    const deleted = txs.filter((t) => t.id !== "feb2");
    expect(budgetCarryOver(foodLine, deleted, ctx("2026-03"))).toBe(4000);
  });

  it("沒開結轉的分類（與它們的總額）每月各自計算；起始月之前的月份也不結轉", () => {
    expect(line(budget(), txs, ctx("2026-03"))).toMatchObject({
      carryOver: 0,
      available: 10000,
      remaining: 1000,
    });
    expect(budgetCarryOver(foodLine, txs, ctx("2025-12"))).toBe(0);
  });

  it("超支扣到額度 ≤ 0：任何支出都算超支，百分比 100", () => {
    const s = line(
      rollingFood(),
      [tx({ id: "big", amount: 25000, date: "2026-01-02" })],
      ctx("2026-02"),
      "food",
    );
    expect(s).toMatchObject({
      carryOver: -15000,
      available: -5000,
      remaining: -5000,
      percent: 100,
      level: "over",
    });
  });

  it("每個分類各自開關結轉，只算範圍內的支出；總額的結轉是頂層分類的加總", () => {
    const plan = budget({
      categoryLimits: [
        { categoryId: "food", limit: 10000, rolloverSince: "2026-01" },
        { categoryId: "lunch", limit: 5000 },
        { categoryId: "traffic", limit: 3000, rolloverSince: "2026-01" },
      ],
    });
    const list = [
      tx({ id: "l", amount: 2000, categoryId: "lunch", date: "2026-01-02" }),
      tx({ id: "t", amount: 5000, categoryId: "traffic", date: "2026-01-03" }),
    ];
    const status = evaluateBudget(plan, list, ctx("2026-02"));
    expect(status.lines.map((l) => [l.line.key, l.carryOver])).toEqual([
      ["total", 6000],
      ["food", 8000],
      ["lunch", 0],
      ["traffic", -2000],
    ]);
  });

  it("分類的結轉起始月可以不同：各自從自己的起始月累計", () => {
    const plan = categoryPlan(
      {},
      {
        categoryLimits: [
          { categoryId: "food", limit: 1000, rolloverSince: "2026-01" },
          { categoryId: "traffic", limit: 1000, rolloverSince: "2026-02" },
        ],
      },
    );
    const status = evaluateBudget(plan, [], ctx("2026-03"));
    expect(status.lines.map((l) => [l.line.key, l.carryOver])).toEqual([
      ["total", 3000],
      ["food", 2000],
      ["traffic", 1000],
    ]);
  });

  it("讀交易的期間從最早的分類結轉起始月開始", () => {
    expect(
      budgetQueryRange(
        [
          categoryPlan(
            {},
            { categoryLimits: [{ categoryId: "food", limit: 1, rolloverSince: "2025-11" }] },
          ),
        ],
        "2026-03",
      ),
    ).toEqual({ from: "2025-11-01", to: "2026-03-31" });
    expect(budgetQueryRange([budget(), rolling], "2026-03")).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
    });
    expect(budgetQueryRange([rolling], "2026-01")).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
    });
  });
});

describe("budgetLineLabel", () => {
  const cat = (o: Partial<Category> & Pick<Category, "id" | "name">): Category => ({
    kind: "expense",
    archived: false,
    sortOrder: 0,
    ...o,
  });
  const byId = new Map(
    [
      cat({ id: "food", name: "餐飲" }),
      cat({ id: "breakfast", name: "早餐", parentId: "food" }),
    ].map((c) => [c.id, c]),
  );

  it("總額、主分類、已刪除的分類", () => {
    expect(budgetLineLabel("total", byId)).toEqual({ name: "總額" });
    const food = budgetLineLabel("food", byId);
    expect(food.name).toBe("餐飲");
    expect(food.parentName).toBeUndefined();
    expect(budgetLineLabel("gone", byId)).toEqual({ name: "（已刪除的分類）" });
  });

  it("子分類帶主分類名稱，文字寫成「主分類 › 子分類」", () => {
    const label = budgetLineLabel("breakfast", byId);
    expect(label).toMatchObject({ name: "早餐", parentName: "餐飲" });
    expect(label.parent?.id).toBe("food");
    expect(budgetLineLabelText(label)).toBe("餐飲 › 早餐");
    expect(budgetLineLabelText(budgetLineLabel("food", byId))).toBe("餐飲");
  });
});
