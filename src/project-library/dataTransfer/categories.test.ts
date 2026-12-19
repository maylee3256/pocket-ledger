import { describe, expect, it } from "vitest";
import type { Category } from "../interface/ledger";
import {
  assertCanDeleteCategory,
  buildCategoryTree,
  CategoryInUseError,
  CategoryRuleError,
  countCategoryReferences,
  isCategoryArchived,
  isContainerCategory,
  moveCategory,
  nextSortOrder,
  otherChildName,
  planOtherChild,
  selectableCategories,
  validateCategory,
} from "./categories";

function cat(overrides: Partial<Category> & { id: string }): Category {
  return { name: overrides.id, kind: "expense", archived: false, sortOrder: 0, ...overrides };
}

const sample: Category[] = [
  cat({ id: "food", sortOrder: 1 }),
  cat({ id: "traffic", sortOrder: 0 }),
  cat({ id: "lunch", parentId: "food", sortOrder: 1 }),
  cat({ id: "breakfast", parentId: "food", sortOrder: 0 }),
  cat({ id: "snack", parentId: "food", sortOrder: 2, archived: true }),
  cat({ id: "salary", kind: "income", sortOrder: 0 }),
  cat({ id: "bonus", kind: "income", parentId: "salary", sortOrder: 0 }),
];

const shape = (nodes: ReturnType<typeof buildCategoryTree>) =>
  nodes.map((n) => [n.category.id, n.children.map((c) => c.id)]);

describe("buildCategoryTree", () => {
  it("依 kind 分組，同層依 sortOrder 排序", () => {
    expect(shape(buildCategoryTree(sample, "expense"))).toEqual([
      ["traffic", []],
      ["food", ["breakfast", "lunch", "snack"]],
    ]);
    expect(shape(buildCategoryTree(sample, "income"))).toEqual([["salary", ["bonus"]]]);
  });

  it("parentId 指向不存在、不同 kind 或子分類時，當成主分類顯示", () => {
    const odd = [
      cat({ id: "a" }),
      cat({ id: "orphan", parentId: "missing", sortOrder: 1 }),
      cat({ id: "cross", parentId: "salary", sortOrder: 2 }),
      cat({ id: "salary", kind: "income" }),
      cat({ id: "child", parentId: "a" }),
      cat({ id: "grandchild", parentId: "child", sortOrder: 3 }),
    ];
    expect(shape(buildCategoryTree(odd, "expense"))).toEqual([
      ["a", ["child"]],
      ["orphan", []],
      ["cross", []],
      ["grandchild", []],
    ]);
  });
});

describe("封存", () => {
  it("主分類封存時，子分類視為封存；取消封存後回到原狀", () => {
    const archivedFood = sample.map((c) => (c.id === "food" ? { ...c, archived: true } : c));
    const lunch = archivedFood.find((c) => c.id === "lunch")!;
    expect(isCategoryArchived(lunch, archivedFood)).toBe(true);
    expect(isCategoryArchived(lunch, sample)).toBe(false);
    const snack = sample.find((c) => c.id === "snack")!;
    expect(isCategoryArchived(snack, sample)).toBe(true);
  });

  it("selectableCategories 排除封存的分類與封存主分類底下的子分類", () => {
    expect(shape(selectableCategories(sample, "expense"))).toEqual([
      ["traffic", []],
      ["food", ["breakfast", "lunch"]],
    ]);
    const archivedFood = sample.map((c) => (c.id === "food" ? { ...c, archived: true } : c));
    expect(shape(selectableCategories(archivedFood, "expense"))).toEqual([["traffic", []]]);
    expect(shape(selectableCategories(sample, "income"))).toEqual([["salary", ["bonus"]]]);
  });
});

describe("nextSortOrder", () => {
  it("排在同層最後；空的同層從 0 開始", () => {
    expect(nextSortOrder(sample, "expense")).toBe(2);
    expect(nextSortOrder(sample, "expense", "food")).toBe(3);
    expect(nextSortOrder(sample, "expense", "traffic")).toBe(0);
    expect(nextSortOrder([], "income")).toBe(0);
  });
});

describe("validateCategory", () => {
  const ok = (draft: Category) => expect(() => validateCategory(draft, sample)).not.toThrow();
  const bad = (draft: Category, message: RegExp) =>
    expect(() => validateCategory(draft, sample)).toThrow(message);

  it("合法的主分類與子分類", () => {
    ok(cat({ id: "new", name: "購物" }));
    ok(cat({ id: "dinner", name: "晚餐", parentId: "food" }));
    ok({ ...sample.find((c) => c.id === "lunch")!, parentId: "traffic" });
  });

  it("名稱必填、去空白後判斷、有長度上限", () => {
    bad(cat({ id: "new", name: "  " }), /請輸入/);
    bad(cat({ id: "new", name: "很".repeat(21) }), /最多/);
  });

  it("子分類只能掛在同 kind 的主分類下", () => {
    bad(cat({ id: "new", name: "x", parentId: "salary" }), /同為支出或收入/);
    bad(cat({ id: "new", name: "x", parentId: "missing" }), /找不到/);
  });

  it("最多兩層：不能掛在子分類下，有子分類的主分類不能變成子分類", () => {
    bad(cat({ id: "new", name: "x", parentId: "lunch" }), /最多兩層/);
    bad({ ...sample.find((c) => c.id === "food")!, parentId: "traffic" }, /底下有子分類/);
    bad({ ...sample.find((c) => c.id === "food")!, parentId: "food" }, /自己/);
  });

  it("建立後不能改 kind", () => {
    bad({ ...sample.find((c) => c.id === "traffic")!, kind: "income" }, /不能改變/);
  });

  it("錯誤型別是 CategoryRuleError", () => {
    expect(() => validateCategory(cat({ id: "n", name: "" }), [])).toThrow(CategoryRuleError);
  });
});

describe("moveCategory", () => {
  const apply = (list: Category[], changed: Category[]) =>
    list.map((c) => changed.find((x) => x.id === c.id) ?? c);
  const order = (list: Category[], parentId?: string) =>
    buildCategoryTree(list, "expense")
      .flatMap((n) => (parentId ? (n.category.id === parentId ? n.children : []) : [n.category]))
      .map((c) => c.id);

  it("同層內上移、下移，不影響其他層與其他 kind", () => {
    let list = apply(sample, moveCategory(sample, "lunch", -1));
    expect(order(list, "food")).toEqual(["lunch", "breakfast", "snack"]);
    list = apply(list, moveCategory(list, "lunch", 1));
    expect(order(list, "food")).toEqual(["breakfast", "lunch", "snack"]);
    list = apply(list, moveCategory(list, "food", -1));
    expect(order(list)).toEqual(["food", "traffic"]);
    expect(order(list, "food")).toEqual(["breakfast", "lunch", "snack"]);
    expect(list.filter((c) => c.kind === "income")).toEqual(
      sample.filter((c) => c.kind === "income"),
    );
  });

  it("只回傳 sortOrder 有變的分類；頂端上移、底端下移、找不到時回傳空陣列", () => {
    expect(moveCategory(sample, "breakfast", -1)).toEqual([]);
    expect(moveCategory(sample, "snack", 1)).toEqual([]);
    expect(moveCategory(sample, "missing", 1)).toEqual([]);
    expect(moveCategory(sample, "breakfast", 1).map((c) => [c.id, c.sortOrder])).toEqual([
      ["lunch", 0],
      ["breakfast", 1],
    ]);
  });

  it("sortOrder 重複的舊資料也能換順序", () => {
    const dup = [cat({ id: "a" }), cat({ id: "b" }), cat({ id: "c" })];
    const list = apply(dup, moveCategory(dup, "c", -1));
    expect(order(list)).toEqual(["a", "c", "b"]);
  });
});

describe("assertCanDeleteCategory", () => {
  it("有交易拒絕、有子分類拒絕、都沒有可刪", () => {
    expect(() => assertCanDeleteCategory("food", { transactionCount: 3, childCount: 0 })).toThrow(
      /3 筆交易，只能封存/,
    );
    try {
      assertCanDeleteCategory("food", { transactionCount: 0, childCount: 2 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CategoryInUseError);
      expect((e as CategoryInUseError).reason).toBe("has-children");
    }
    expect(() =>
      assertCanDeleteCategory("food", { transactionCount: 0, childCount: 0 }),
    ).not.toThrow();
  });

  it("被週期規則或預算引用時拒絕，訊息提示可以用合併", () => {
    const usage = { transactionCount: 0, childCount: 0 };
    expect(() => assertCanDeleteCategory("food", { ...usage, recurringCount: 1 })).toThrow(
      /1 個週期規則.*合併/,
    );
    expect(() => assertCanDeleteCategory("food", { ...usage, budgetCount: 2 })).toThrow(
      /2 個預算.*合併/,
    );
    expect(() =>
      assertCanDeleteCategory("food", { ...usage, recurringCount: 0, budgetCount: 0 }),
    ).not.toThrow();
  });
});

describe("countCategoryReferences", () => {
  it("數範本 categoryId 相符的規則、categoryIds 包含的預算", () => {
    const template = { type: "expense" as const, amount: 1, accountId: "cash" };
    expect(
      countCategoryReferences("food", {
        recurring: [
          {
            id: "r1",
            frequency: "monthly",
            interval: 1,
            nextDate: "2027-01-01",
            template: { ...template, categoryId: "food" },
          },
          {
            id: "r2",
            frequency: "monthly",
            interval: 1,
            nextDate: "2027-01-01",
            template: { ...template, categoryId: "other" },
          },
        ],
        budgets: [
          {
            id: "b1",
            name: "a",
            categoryLimits: [
              { categoryId: "other", limit: 1 },
              { categoryId: "food", limit: 1 },
            ],
          },
          { id: "b2", name: "b", categoryLimits: [{ categoryId: "traffic", limit: 1 }] },
        ],
      }),
    ).toEqual({ recurringCount: 1, budgetCount: 1 });
  });
});

describe("容器規則", () => {
  it("有子分類（含已封存的子分類）的主分類是容器；子分類、沒有子分類的主分類、不存在的 id 不是", () => {
    expect(isContainerCategory("food", sample)).toBe(true);
    expect(isContainerCategory("salary", sample)).toBe(true);
    expect(isContainerCategory("traffic", sample)).toBe(false);
    expect(isContainerCategory("lunch", sample)).toBe(false);
    expect(isContainerCategory("missing", sample)).toBe(false);
    const onlyArchivedChild = [cat({ id: "a" }), cat({ id: "a1", parentId: "a", archived: true })];
    expect(isContainerCategory("a", onlyArchivedChild)).toBe(true);
  });

  it("「其他」子分類名稱：主分類名稱加（其他），超過長度上限時只叫「其他」", () => {
    expect(otherChildName(" 餐飲 ")).toBe("餐飲（其他）");
    expect(otherChildName("一二三四五六七八九十一二三四五六七")).toBe("其他");
  });

  it("planOtherChild：建立新的子分類，沿用主分類的圖示，排在同層最後", () => {
    const parent = cat({ id: "food", name: "餐飲", icon: "utensils", sortOrder: 1 });
    expect(planOtherChild(parent, sample)).toEqual({
      created: true,
      child: {
        id: "food-other",
        name: "餐飲（其他）",
        kind: "expense",
        archived: false,
        parentId: "food",
        sortOrder: 3,
        icon: "utensils",
      },
    });
  });

  it("planOtherChild：已有同名、未封存的子分類就沿用；id 被占用時換一個", () => {
    const parent = cat({ id: "food", name: "餐飲" });
    const existing = cat({ id: "x", name: "餐飲（其他）", parentId: "food" });
    expect(planOtherChild(parent, [parent, existing])).toEqual({ child: existing, created: false });

    const archived = cat({
      id: "food-other",
      name: "餐飲（其他）",
      parentId: "food",
      archived: true,
    });
    const { child, created } = planOtherChild(parent, [parent, archived]);
    expect(created).toBe(true);
    expect(child.id).toBe("food-other-2");
  });
});
