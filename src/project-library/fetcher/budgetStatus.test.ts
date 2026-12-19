import { describe, expect, it } from "vitest";
import type { Category } from "../interface/ledger";
import { createMemorySource } from "./memorySource";
import { categoriesInTreeOrder, loadBudgetStatuses } from "./budgetStatus";

const category = (o: Partial<Category> & Pick<Category, "id">): Category => ({
  name: o.id,
  kind: "expense",
  archived: false,
  sortOrder: 0,
  ...o,
});

describe("loadBudgetStatuses", () => {
  it("沒有方案回傳空陣列", async () => {
    expect(await loadBudgetStatuses(createMemorySource(), "2026-12", "TWD")).toEqual([]);
  });

  it("每個方案依分類樹順序列出總額與分類；分類結轉會讀到起始月的交易，總額不結轉", async () => {
    const source = createMemorySource();
    await source.saveAccount({
      id: "cash",
      name: "現金",
      type: "cash",
      currency: "TWD",
      initialBalance: 0,
      archived: false,
      sortOrder: 0,
    });
    await source.saveCategory(category({ id: "traffic", sortOrder: 1 }));
    await source.saveCategory(category({ id: "food", sortOrder: 0 }));
    await source.saveCategory(category({ id: "lunch", parentId: "food", sortOrder: 0 }));
    const base = { type: "expense" as const, accountId: "cash", createdAt: 0, updatedAt: 0 };
    await source.saveTransactions([
      { ...base, id: "a", amount: 1000, date: "2026-12-05", categoryId: "lunch" },
      { ...base, id: "b", amount: 500, date: "2026-11-05", categoryId: "traffic" },
      { ...base, id: "c", amount: 300, date: "2026-12-06", categoryId: "traffic" },
    ]);
    await source.saveBudget({
      id: "m",
      name: "日常",
      totalLimit: 2000,
      categoryLimits: [
        { categoryId: "traffic", limit: 400, rolloverSince: "2026-11" },
        { categoryId: "lunch", limit: 900, rolloverSince: "2026-11" },
        { categoryId: "food", limit: 1500 },
      ],
    });
    const [status] = await loadBudgetStatuses(source, "2026-12", "TWD");
    expect(status.lines.map((l) => [l.line.key, l.spent, l.carryOver, l.level])).toEqual([
      ["total", 1300, 0, "ok"],
      ["food", 1000, 0, "ok"],
      ["lunch", 1000, 900, "ok"],
      ["traffic", 300, -100, "warning"],
    ]);
  });
});

describe("categoriesInTreeOrder", () => {
  it("主分類後接子分類，其他種類接在後面", () => {
    const list = [
      category({ id: "b", sortOrder: 1 }),
      category({ id: "salary", kind: "income" }),
      category({ id: "a1", parentId: "a" }),
      category({ id: "a", sortOrder: 0 }),
    ];
    expect(categoriesInTreeOrder(list).map((c) => c.id)).toEqual(["a", "a1", "b", "salary"]);
  });
});
