import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  buildCategoryBreakdown,
  foldSmallShares,
  OTHER_KEY,
  sharePercent,
  splitSubcategories,
  transactionsOfShare,
  UNCATEGORIZED_KEY,
} from "./categoryReport";
import { buildMonthlyOverview } from "./monthlyReport";

function account(id: string, currency = "TWD"): Account {
  return { id, name: id, type: "bank", currency, initialBalance: 0, archived: false, sortOrder: 0 };
}

function category(
  id: string,
  kind: Category["kind"],
  sortOrder: number,
  parentId?: string,
  archived = false,
): Category {
  return { id, name: id, kind, sortOrder, parentId, archived };
}

let seq = 0;
function tx(fields: Pick<Transaction, "type" | "amount"> & Partial<Transaction>): Transaction {
  seq += 1;
  return {
    id: `t${seq}`,
    accountId: "cash",
    date: "2026-12-05",
    createdAt: seq,
    updatedAt: seq,
    ...fields,
  };
}

const accounts = [account("cash"), account("bank"), account("usd", "USD")];
const categories = [
  category("food", "expense", 0),
  category("breakfast", "expense", 0, "food"),
  category("dinner", "expense", 1, "food"),
  category("transport", "expense", 1),
  category("fun", "expense", 2, undefined, true), // 封存的分類照樣計入
  category("salary", "income", 0),
  category("bonus", "income", 1),
];

const txs = [
  tx({ type: "expense", amount: 80, categoryId: "breakfast" }),
  tx({ type: "expense", amount: 120, categoryId: "breakfast" }),
  tx({ type: "expense", amount: 300, categoryId: "dinner" }),
  tx({ type: "expense", amount: 50, categoryId: "food" }), // 主分類本身
  tx({ type: "expense", amount: 400, categoryId: "transport" }),
  tx({ type: "expense", amount: 90, categoryId: "fun" }),
  tx({ type: "expense", amount: 60 }), // 沒選分類
  tx({ type: "expense", amount: 70, categoryId: "deleted" }), // 分類已刪
  tx({ type: "expense", amount: 1050, accountId: "usd", baseAmount: 331, categoryId: "transport" }),
  tx({ type: "expense", amount: 999, accountId: "usd", categoryId: "food" }), // 缺匯率
  tx({ type: "transfer", amount: 20000, toAccountId: "bank" }),
  tx({ type: "income", amount: 50000, accountId: "bank", categoryId: "salary" }),
  tx({ type: "income", amount: 3000, categoryId: "bonus" }),
];

describe("buildCategoryBreakdown", () => {
  const expense = buildCategoryBreakdown(txs, categories, accounts, "expense", "TWD");

  it("子分類併入主分類，主分類由大到小", () => {
    expect(expense.slices.map((s) => [s.key, s.amount, s.count])).toEqual([
      ["transport", 731, 2],
      ["food", 550, 4],
      [UNCATEGORIZED_KEY, 130, 2],
      ["fun", 90, 1],
    ]);
  });

  it("主分類展開子分類：子分類＋未細分，加總等於主分類", () => {
    const food = expense.slices.find((s) => s.key === "food")!;
    expect(food.children.map((c) => [c.key, c.amount, c.count])).toEqual([
      ["dinner", 300, 1],
      ["breakfast", 200, 2],
      ["food:direct", 50, 1],
    ]);
    expect(food.children.reduce((sum, c) => sum + c.amount, 0)).toBe(food.amount);
  });

  it("沒有子分類交易的主分類不必展開", () => {
    expect(expense.slices.find((s) => s.key === "transport")!.children).toEqual([]);
    expect(expense.slices.find((s) => s.key === UNCATEGORIZED_KEY)!.children).toEqual([]);
  });

  it("各分類加總等於 R01 的支出與收入總額；轉帳不計入；缺匯率另計筆數", () => {
    const overview = buildMonthlyOverview("2026-12", txs, accounts, "TWD", "2026-12-12");
    const income = buildCategoryBreakdown(txs, categories, accounts, "income", "TWD");
    const sum = (b: typeof expense) => b.slices.reduce((s, x) => s + x.amount, 0);

    expect(expense.total).toBe(overview.summary.expense);
    expect(sum(expense)).toBe(expense.total);
    expect(income.total).toBe(overview.summary.income);
    expect(sum(income)).toBe(income.total);
    expect(expense.missingRateCount + income.missingRateCount).toBe(overview.missingRateCount);
    expect(expense.missingRateCount).toBe(1);
    expect(expense.count).toBe(9);
  });

  it("支出／收入切換：只看該 kind 的交易", () => {
    const income = buildCategoryBreakdown(txs, categories, accounts, "income", "TWD");
    expect(income.kind).toBe("income");
    expect(income.slices.map((s) => [s.key, s.amount])).toEqual([
      ["salary", 50000],
      ["bonus", 3000],
    ]);
    expect(income.missingRateCount).toBe(0);
  });

  it("只有轉帳或沒有交易：總額 0、沒有分類", () => {
    const onlyTransfer = [tx({ type: "transfer", amount: 500, toAccountId: "bank" })];
    const b = buildCategoryBreakdown(onlyTransfer, categories, accounts, "expense", "TWD");
    expect(b).toEqual({ kind: "expense", total: 0, count: 0, slices: [], missingRateCount: 0 });
  });

  it("同額依分類排序，結果穩定", () => {
    const tie = [
      tx({ type: "expense", amount: 100, categoryId: "transport" }),
      tx({ type: "expense", amount: 100, categoryId: "food" }),
    ];
    const b = buildCategoryBreakdown(tie, categories, accounts, "expense", "TWD");
    expect(b.slices.map((s) => s.key)).toEqual(["food", "transport"]);
  });

  it("parentId 指到子分類（舊資料）時當作主分類", () => {
    const odd = [...categories, category("nested", "expense", 5, "breakfast")];
    const b = buildCategoryBreakdown(
      [tx({ type: "expense", amount: 10, categoryId: "nested" })],
      odd,
      accounts,
      "expense",
      "TWD",
    );
    expect(b.slices.map((s) => s.key)).toEqual(["nested"]);
  });
});

describe("transactionsOfShare", () => {
  const amounts = (key: string, kind: "expense" | "income" = "expense") =>
    transactionsOfShare(txs, categories, kind, key).map((t) => t.amount);

  it("主分類含子分類與主分類本身；含缺匯率的那筆", () => {
    expect(amounts("food")).toEqual([80, 120, 300, 50, 999]);
  });

  it("子分類、未細分各自只列自己的", () => {
    expect(amounts("breakfast")).toEqual([80, 120]);
    expect(amounts("food:direct")).toEqual([50, 999]);
  });

  it("未分類含沒選分類與分類已刪；只看該 kind、不含轉帳", () => {
    expect(amounts(UNCATEGORIZED_KEY)).toEqual([60, 70]);
    expect(amounts("salary", "income")).toEqual([50000]);
    expect(amounts("salary")).toEqual([]);
  });

  it("筆數跟圓餅一致（扣掉缺匯率）", () => {
    const expense = buildCategoryBreakdown(txs, categories, accounts, "expense", "TWD");
    for (const slice of expense.slices) {
      const missing = slice.key === "food" ? 1 : 0;
      expect(amounts(slice.key)).toHaveLength(slice.count + missing);
    }
  });

  it("退款算支出，列在原支出的分類", () => {
    const refund = tx({ type: "income", amount: 30, categoryId: "transport", refundOfId: "x" });
    expect(
      transactionsOfShare([refund], categories, "expense", "transport").map((t) => t.id),
    ).toEqual([refund.id]);
    expect(transactionsOfShare([refund], categories, "income", "transport")).toEqual([]);
  });
});

describe("splitSubcategories", () => {
  const expense = buildCategoryBreakdown(txs, categories, accounts, "expense", "TWD");
  const split = splitSubcategories(expense.slices);

  it("有子分類的主分類拆成子分類＋未細分，跟其他主分類同一層由大到小", () => {
    expect(split.map((s) => [s.key, s.name, s.amount])).toEqual([
      ["transport", "transport", 731],
      ["dinner", "food・dinner", 300],
      ["breakfast", "food・breakfast", 200],
      [UNCATEGORIZED_KEY, "未分類", 130],
      ["fun", "fun", 90],
      ["food:direct", "food・未細分", 50],
    ]);
    expect(split.every((s) => s.children.length === 0)).toBe(true);
  });

  it("加總不變", () => {
    expect(split.reduce((sum, s) => sum + s.amount, 0)).toBe(expense.total);
  });
});

describe("sharePercent", () => {
  it("小數一位四捨五入；total 為 0 回 0", () => {
    expect(sharePercent(1, 3)).toBe(33.3);
    expect(sharePercent(2, 3)).toBe(66.7);
    expect(sharePercent(5, 5)).toBe(100);
    expect(sharePercent(0, 0)).toBe(0);
  });
});

describe("foldSmallShares", () => {
  const shares = [50, 40, 30, 20, 10].map((amount, i) => ({
    key: `c${i}`,
    name: `c${i}`,
    amount,
    count: 1,
    children: [],
  }));

  it("沒超過上限原樣回傳", () => {
    expect(foldSmallShares(shares, 5).map((s) => s.key)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
  });

  it("超過上限：保留前 N−1 大，其餘併成其他，總額不變", () => {
    const folded = foldSmallShares(shares, 3);
    expect(folded.map((s) => [s.key, s.amount, s.count])).toEqual([
      ["c0", 50, 1],
      ["c1", 40, 1],
      [OTHER_KEY, 60, 3],
    ]);
  });
});
