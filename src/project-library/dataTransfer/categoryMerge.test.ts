import { describe, expect, it } from "vitest";
import type { Budget, Category, RecurringRule } from "../interface/ledger";
import { CategoryRuleError } from "./categories";
import {
  categoryMergeTargets,
  planCategoryMerge,
  remapBudgetCategory,
  remapRecurringCategory,
} from "./categoryMerge";

function cat(overrides: Partial<Category> & { id: string }): Category {
  return { name: overrides.id, kind: "expense", archived: false, sortOrder: 0, ...overrides };
}

const sample: Category[] = [
  cat({ id: "food", sortOrder: 0 }),
  cat({ id: "breakfast", parentId: "food", sortOrder: 0 }),
  cat({ id: "lunch", parentId: "food", sortOrder: 1 }),
  cat({ id: "dining", sortOrder: 1 }),
  cat({ id: "cafe", parentId: "dining", sortOrder: 0 }),
  cat({ id: "snack", parentId: "dining", sortOrder: 1, archived: true }),
  cat({ id: "old", sortOrder: 2, archived: true }),
  cat({ id: "oldChild", parentId: "old", sortOrder: 0 }),
  cat({ id: "traffic", sortOrder: 3 }),
  cat({ id: "salary", kind: "income", sortOrder: 0 }),
];

/** dining 沒有子分類的版本 */
const withoutDiningChildren = sample.filter((c) => c.parentId !== "dining");

describe("planCategoryMerge", () => {
  it("沒有子分類：只封存 A", () => {
    const plan = planCategoryMerge("dining", "traffic", withoutDiningChildren);
    expect(plan.categories).toEqual([cat({ id: "dining", sortOrder: 1, archived: true })]);
    expect(plan.movedChildIds).toEqual([]);
  });

  it("可以合併到子分類，包括同一個主分類底下的另一個子分類", () => {
    expect(planCategoryMerge("traffic", "cafe", sample).to.id).toBe("cafe");
    expect(planCategoryMerge("lunch", "breakfast", sample).categories).toEqual([
      cat({ id: "lunch", parentId: "food", sortOrder: 1, archived: true }),
    ]);
  });

  it("有子分類的主分類：子分類搬到 B 底下、排在 B 現有子分類之後，保留封存狀態", () => {
    const plan = planCategoryMerge("food", "dining", sample);
    expect(plan.movedChildIds).toEqual(["breakfast", "lunch"]);
    expect(plan.categories).toEqual([
      cat({ id: "food", sortOrder: 0, archived: true }),
      cat({ id: "breakfast", parentId: "dining", sortOrder: 2 }),
      cat({ id: "lunch", parentId: "dining", sortOrder: 3 }),
    ]);
    const archivedChild = planCategoryMerge("dining", "traffic", sample).categories;
    expect(archivedChild.find((c) => c.id === "snack")).toMatchObject({
      parentId: "traffic",
      archived: true,
    });
  });

  it("已封存的 A 仍可合併", () => {
    expect(planCategoryMerge("old", "traffic", sample).movedChildIds).toEqual(["oldChild"]);
  });

  it.each([
    ["food", "food", /自己/],
    ["food", "salary", /同為支出或收入/],
    ["traffic", "old", /已封存/],
    ["traffic", "snack", /已封存/],
    // 主分類封存，子分類一併視為封存
    ["traffic", "oldChild", /已封存/],
    // 有子分類只能合併到主分類（最多兩層），包含自己的子分類
    ["food", "cafe", /最多兩層/],
    ["food", "lunch", /最多兩層/],
    // 容器分類不能記帳：沒有子分類的 A 只能合到 B 的子分類，包括子分類合回自己的主分類
    ["traffic", "food", /底下有子分類/],
    ["lunch", "food", /底下有子分類/],
    ["missing", "food", /找不到要合併/],
    ["food", "missing", /找不到合併的目標/],
  ])("拒絕 %s → %s", (from, to, message) => {
    expect(() => planCategoryMerge(from, to, sample)).toThrow(CategoryRuleError);
    expect(() => planCategoryMerge(from, to, sample)).toThrow(message);
  });

  it("不改到傳入的陣列", () => {
    const copy = structuredClone(sample);
    planCategoryMerge("food", "dining", copy);
    expect(copy).toEqual(sample);
  });
});

describe("categoryMergeTargets", () => {
  it("只列合法目標，依分類樹順序", () => {
    // 有子分類的主分類（food、dining）不是沒有子分類的 A 的合法目標
    expect(categoryMergeTargets("traffic", sample).map((c) => c.id)).toEqual([
      "breakfast",
      "lunch",
      "cafe",
    ]);
    expect(categoryMergeTargets("food", sample).map((c) => c.id)).toEqual(["dining", "traffic"]);
    expect(categoryMergeTargets("salary", sample)).toEqual([]);
    expect(categoryMergeTargets("missing", sample)).toEqual([]);
  });
});

describe("remapBudgetCategory / remapRecurringCategory", () => {
  const budget = (...limits: [string, number][]): Budget => ({
    id: "b",
    name: "日常",
    categoryLimits: limits.map(([categoryId, limit]) => ({ categoryId, limit })),
  });

  it("方案裡 A 的金額改記到 B；同時有 B 時金額相加；沒有 A 回傳 null", () => {
    expect(remapBudgetCategory(budget(["a", 100], ["x", 5]), "a", "b")?.categoryLimits).toEqual([
      { categoryId: "x", limit: 5 },
      { categoryId: "b", limit: 100 },
    ]);
    expect(remapBudgetCategory(budget(["a", 100], ["b", 30]), "a", "b")?.categoryLimits).toEqual([
      { categoryId: "b", limit: 130 },
    ]);
    expect(remapBudgetCategory(budget(["x", 1]), "a", "b")).toBeNull();
    expect(remapBudgetCategory(budget(), "a", "b")).toBeNull();
  });

  it("結轉設定：B 沒有金額時沿用 A 的；兩者都有時保留 B 的", () => {
    const withRollover = (rollA?: string, rollB?: string, hasB = true): Budget => ({
      id: "b",
      name: "日常",
      categoryLimits: [
        { categoryId: "a", limit: 100, ...(rollA && { rolloverSince: rollA }) },
        ...(hasB ? [{ categoryId: "b", limit: 30, ...(rollB && { rolloverSince: rollB }) }] : []),
      ],
    });
    expect(
      remapBudgetCategory(withRollover("2026-01", undefined, false), "a", "b")?.categoryLimits,
    ).toEqual([{ categoryId: "b", limit: 100, rolloverSince: "2026-01" }]);
    expect(remapBudgetCategory(withRollover("2026-01"), "a", "b")?.categoryLimits).toEqual([
      { categoryId: "b", limit: 130 },
    ]);
    expect(
      remapBudgetCategory(withRollover(undefined, "2026-05"), "a", "b")?.categoryLimits,
    ).toEqual([{ categoryId: "b", limit: 130, rolloverSince: "2026-05" }]);
  });

  it("週期規則範本引用 A 改成 B；沒引用回傳 null", () => {
    const rule: RecurringRule = {
      id: "r",
      frequency: "monthly",
      interval: 1,
      nextDate: "2027-01-01",
      template: { type: "expense", amount: 100, accountId: "cash", categoryId: "a" },
    };
    expect(remapRecurringCategory(rule, "a", "b")?.template.categoryId).toBe("b");
    expect(remapRecurringCategory(rule, "x", "b")).toBeNull();
    expect(rule.template.categoryId).toBe("a");
  });
});
