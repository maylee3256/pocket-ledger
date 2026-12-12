import { describe, expect, it } from "vitest";
import { createMemorySource } from "./memorySource";
import { loadBudgetStatuses } from "./budgetStatus";

describe("loadBudgetStatuses", () => {
  it("沒有預算回傳空陣列", async () => {
    expect(await loadBudgetStatuses(createMemorySource(), "2026-12", "TWD")).toEqual([]);
  });

  it("每月與整個專案預算一起算；同一筆交易不會因兩種查詢重複計入", async () => {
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
    const base = { type: "expense" as const, accountId: "cash", createdAt: 0, updatedAt: 0 };
    await source.saveTransactions([
      { ...base, id: "a", amount: 1000, date: "2026-12-05", projectId: "trip" },
      { ...base, id: "b", amount: 500, date: "2026-11-05", projectId: "trip" },
      { ...base, id: "c", amount: 300, date: "2026-12-06" },
    ]);
    await source.saveBudget({ id: "m", name: "每月", period: "monthly", limit: 2000 });
    await source.saveBudget({
      id: "p",
      name: "旅費",
      period: "custom",
      limit: 1200,
      projectId: "trip",
    });
    const statuses = await loadBudgetStatuses(source, "2026-12", "TWD");
    expect(statuses.map((s) => [s.budget.id, s.spent, s.level])).toEqual([
      ["m", 1300, "ok"],
      ["p", 1500, "over"],
    ]);
  });
});
