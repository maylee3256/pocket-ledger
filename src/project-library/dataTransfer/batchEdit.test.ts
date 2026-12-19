import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  batchDeletionMessage,
  batchEditMessage,
  BatchEditError,
  describeSkips,
  planBatchAccountChange,
  planBatchCategoryChange,
  planBatchDeletion,
} from "./batchEdit";

const NOW = 1_800_000_000_000;

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: "t1",
    type: "expense",
    amount: 100,
    accountId: "cash",
    categoryId: "food",
    date: "2026-12-01",
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

const account = (id: string, overrides: Partial<Account> = {}): Account => ({
  id,
  name: id,
  type: "cash",
  currency: "TWD",
  initialBalance: 0,
  archived: false,
  sortOrder: 0,
  ...overrides,
});

const category = (id: string, overrides: Partial<Category> = {}): Category => ({
  id,
  name: id,
  kind: "expense",
  archived: false,
  sortOrder: 0,
  ...overrides,
});

const lunch = tx({ id: "lunch" });
const dinner = tx({ id: "dinner", categoryId: "snack" });
const salary = tx({ id: "salary", type: "income", categoryId: "pay" });
const transfer = tx({
  id: "x1",
  type: "transfer",
  amount: 1000,
  accountId: "bank",
  toAccountId: "cash",
  categoryId: undefined,
});
const fee = tx({
  id: "x1-fee",
  amount: 15,
  accountId: "bank",
  categoryId: "fee",
  feeForTransferId: "x1",
});
const all = [lunch, dinner, salary, transfer, fee];

const categories = [
  category("food"),
  category("snack"),
  category("fee"),
  category("pay", { kind: "income" }),
  category("bonus", { kind: "income" }),
  category("old", { archived: true }),
  category("parent-archived", { archived: true }),
  category("child-of-archived", { parentId: "parent-archived" }),
];

const accounts = [
  account("cash"),
  account("bank"),
  account("card", { type: "credit" }),
  account("usd", { currency: "USD" }),
  account("closed", { archived: true }),
];

describe("planBatchCategoryChange", () => {
  it("只改同 kind 的交易；轉帳、收入略過並說明原因", () => {
    const plan = planBatchCategoryChange(
      ["lunch", "dinner", "salary", "x1"],
      all,
      categories,
      "snack",
      NOW,
    );
    expect(plan.updated).toEqual([{ ...lunch, categoryId: "snack", updatedAt: NOW }]);
    expect(plan.previous).toEqual([lunch]);
    expect(plan.changedCount).toBe(1);
    expect(plan.skipped).toEqual([
      { id: "dinner", reason: "unchanged" },
      { id: "salary", reason: "kind-mismatch" },
      { id: "x1", reason: "transfer" },
    ]);
  });

  it("選收入分類時只改收入", () => {
    const plan = planBatchCategoryChange(["lunch", "salary"], all, categories, "bonus", NOW);
    expect(plan.updated.map((t) => [t.id, t.categoryId])).toEqual([["salary", "bonus"]]);
    expect(plan.skipped).toEqual([{ id: "lunch", reason: "kind-mismatch" }]);
  });

  it("手續費是一般支出，可以改分類，feeForTransferId 保留", () => {
    const plan = planBatchCategoryChange(["x1-fee"], all, categories, "food", NOW);
    expect(plan.updated).toEqual([{ ...fee, categoryId: "food", updatedAt: NOW }]);
  });

  it("已不存在、重複選取：不存在略過，重複只算一次", () => {
    const plan = planBatchCategoryChange(["lunch", "lunch", "gone"], all, categories, "snack");
    expect(plan.updated).toHaveLength(1);
    expect(plan.skipped).toEqual([{ id: "gone", reason: "missing" }]);
  });

  it("其他欄位原樣保留，只動 categoryId 與 updatedAt", () => {
    const detailed = tx({ id: "d", time: "08:00", note: "早餐", projectId: "trip" });
    const [updated] = planBatchCategoryChange(["d"], [detailed], categories, "snack", NOW).updated;
    expect(updated).toEqual({ ...detailed, categoryId: "snack", updatedAt: NOW });
  });

  it("目標分類不存在、已封存、主分類已封存：整批不合法", () => {
    for (const id of ["nope", "old", "child-of-archived"]) {
      expect(() => planBatchCategoryChange(["lunch"], all, categories, id)).toThrow(BatchEditError);
    }
  });

  it("目標是有子分類的主分類：整批不合法，要選子分類", () => {
    const withChild = [...categories, category("food-lunch", { parentId: "food" })];
    expect(() => planBatchCategoryChange(["lunch"], all, withChild, "food")).toThrow(
      /底下有子分類/,
    );
  });
});

describe("planBatchAccountChange", () => {
  it("收支改 accountId；轉帳改轉出帳戶，手續費跟著走", () => {
    const plan = planBatchAccountChange(["lunch", "x1"], all, accounts, "card", NOW);
    expect(plan.updated).toEqual([
      { ...lunch, accountId: "card", updatedAt: NOW },
      { ...transfer, accountId: "card", updatedAt: NOW },
      { ...fee, accountId: "card", updatedAt: NOW },
    ]);
    // 轉入帳戶不動
    expect(plan.updated[1].toAccountId).toBe("cash");
    expect(plan.previous).toEqual([lunch, transfer, fee]);
    // 手續費跟著轉帳，不另計
    expect(plan.changedCount).toBe(2);
    expect(plan.skipped).toEqual([]);
  });

  it("轉帳與手續費都選：手續費只改一次、不算略過", () => {
    const plan = planBatchAccountChange(["x1-fee", "x1"], all, accounts, "card", NOW);
    expect(plan.updated.map((t) => t.id)).toEqual(["x1", "x1-fee"]);
    expect(plan.changedCount).toBe(1);
    expect(plan.skipped).toEqual([]);
  });

  it("單獨選手續費：略過（手續費要跟著轉帳的轉出帳戶）", () => {
    const plan = planBatchAccountChange(["x1-fee", "lunch"], all, accounts, "card", NOW);
    expect(plan.updated.map((t) => t.id)).toEqual(["lunch"]);
    expect(plan.skipped).toEqual([{ id: "x1-fee", reason: "fee-follows-transfer" }]);
  });

  it("轉帳的轉入帳戶就是目標帳戶：略過，不讓轉出與轉入相同，手續費也不動", () => {
    const plan = planBatchAccountChange(["x1", "salary"], all, accounts, "cash", NOW);
    expect(plan.updated.map((t) => t.id)).toEqual([]);
    expect(plan.skipped).toEqual([
      { id: "x1", reason: "same-as-to-account" },
      { id: "salary", reason: "unchanged" },
    ]);
  });

  it("目標帳戶幣別不同：略過，不換到不同幣別", () => {
    const plan = planBatchAccountChange(["lunch", "x1"], all, accounts, "usd", NOW);
    expect(plan.updated).toEqual([]);
    expect(plan.skipped).toEqual([
      { id: "lunch", reason: "currency-mismatch" },
      { id: "x1", reason: "currency-mismatch" },
    ]);
  });

  it("轉入帳戶幣別跟目標不同：略過", () => {
    const usdIn = tx({
      id: "x2",
      type: "transfer",
      accountId: "usd",
      toAccountId: "usd2",
      categoryId: undefined,
    });
    const usdAccounts = [...accounts, account("usd2", { currency: "USD" })];
    // 原帳戶是 USD，換到 TWD 本來就擋；這裡驗證原帳戶不明時改看轉入帳戶
    const orphan = { ...usdIn, accountId: "deleted" };
    const plan = planBatchAccountChange(["x2"], [orphan], usdAccounts, "cash", NOW);
    expect(plan.skipped).toEqual([{ id: "x2", reason: "currency-mismatch" }]);
  });

  it("手續費原本就跟轉帳不同帳戶（舊資料）：改轉帳時一起修正", () => {
    const drifted = { ...fee, accountId: "cash" };
    const plan = planBatchAccountChange(["x1"], [transfer, drifted], accounts, "card", NOW);
    expect(plan.updated.map((t) => [t.id, t.accountId])).toEqual([
      ["x1", "card"],
      ["x1-fee", "card"],
    ]);
  });

  it("目標帳戶不存在或已封存：整批不合法", () => {
    expect(() => planBatchAccountChange(["lunch"], all, accounts, "nope")).toThrow(BatchEditError);
    expect(() => planBatchAccountChange(["lunch"], all, accounts, "closed")).toThrow(
      BatchEditError,
    );
  });
});

describe("planBatchDeletion", () => {
  it("轉帳連同手續費；合併多筆、去重", () => {
    const plan = planBatchDeletion(["lunch", "x1", "lunch"], all);
    expect(plan.deleteIds).toEqual(["lunch", "x1", "x1-fee"]);
    expect(plan.removed).toEqual([lunch, transfer, fee]);
    expect(plan.selectedCount).toBe(2);
    expect(plan.feeCount).toBe(1);
  });

  it("轉帳與手續費都選：手續費算在選取筆數，不重複刪", () => {
    const plan = planBatchDeletion(["x1-fee", "x1"], all);
    expect(plan.deleteIds).toEqual(["x1-fee", "x1"]);
    expect(plan.selectedCount).toBe(2);
    expect(plan.feeCount).toBe(0);
  });

  it("已不存在的略過", () => {
    const plan = planBatchDeletion(["gone", "salary"], all);
    expect(plan.deleteIds).toEqual(["salary"]);
    expect(plan.skipped).toEqual([{ id: "gone", reason: "missing" }]);
  });
});

describe("提示文字", () => {
  it("略過原因依種類合計", () => {
    expect(
      describeSkips([
        { id: "a", reason: "transfer" },
        { id: "b", reason: "kind-mismatch" },
        { id: "c", reason: "transfer" },
      ]),
    ).toBe("略過 3 筆：轉帳沒有分類 2 筆、收支類型不同 1 筆");
    expect(describeSkips([])).toBe("");
  });

  it("改分類／帳戶", () => {
    const plan = planBatchCategoryChange(["lunch", "x1"], all, categories, "snack");
    expect(batchEditMessage("分類", plan)).toBe("已改 1 筆分類，略過 1 筆：轉帳沒有分類 1 筆");
    const none = planBatchCategoryChange(["x1"], all, categories, "snack");
    expect(batchEditMessage("分類", none)).toBe("沒有改到分類，略過 1 筆：轉帳沒有分類 1 筆");
  });

  it("刪除：不帶金額，註明手續費", () => {
    expect(batchDeletionMessage(planBatchDeletion(["lunch", "x1"], all))).toBe(
      "已刪除 2 筆（含手續費 1 筆）",
    );
  });
});

describe("planBatchAccountChange：X07 銷帳差額", () => {
  const accounts = [account("bank"), account("card"), account("amy", { type: "debt" })];
  const repay = tx({
    id: "r1",
    type: "transfer",
    accountId: "bank",
    toAccountId: "amy",
    categoryId: undefined,
    amount: 1000,
  });
  const diff = tx({
    id: "r1-settle",
    accountId: "bank",
    categoryId: "fee",
    amount: 15,
    settlementForTransferId: "r1",
  });

  it("還款改付款帳戶時差額跟著走；單選差額時略過", () => {
    const plan = planBatchAccountChange(["r1"], [repay, diff], accounts, "card", NOW);
    expect(plan.updated.map((t) => [t.id, t.accountId])).toEqual([
      ["r1", "card"],
      ["r1-settle", "card"],
    ]);
    const only = planBatchAccountChange(["r1-settle"], [repay, diff], accounts, "card", NOW);
    expect(only.skipped).toEqual([{ id: "r1-settle", reason: "fee-follows-transfer" }]);
  });
});

describe("planBatchAccountChange：X08 勾選銷帳", () => {
  const accounts = [account("bank"), account("card"), account("amy", { type: "debt" })];
  // 代墊 1000、收款 800，差額 200 記成 amy 帳戶上的支出
  const lend = tx({
    id: "lend",
    type: "transfer",
    accountId: "bank",
    toAccountId: "amy",
    categoryId: undefined,
    amount: 1000,
    debtClearingId: "clr",
  });
  const receive = tx({
    id: "recv",
    type: "transfer",
    accountId: "amy",
    toAccountId: "bank",
    categoryId: undefined,
    amount: 800,
    debtClearingId: "clr",
  });
  const diff = tx({
    id: "clr",
    accountId: "amy",
    categoryId: "food",
    amount: 200,
    debtClearingId: "clr",
  });
  const all = [lend, receive, diff];

  it("只改一般帳戶那一邊（代墊的付款帳戶）時保留銷帳", () => {
    const plan = planBatchAccountChange(["lend"], all, accounts, "card", NOW);
    expect(plan.updated).toEqual([{ ...lend, accountId: "card", updatedAt: NOW }]);
    expect(plan.deleteIds).toBeUndefined();
    expect(batchEditMessage("帳戶", plan)).toBe("已改 1 筆帳戶");
  });

  it("把差額搬離對象帳戶時整組解除：差額刪除、其他筆拿掉標記，可復原", () => {
    const plan = planBatchAccountChange(["clr"], all, accounts, "card", NOW);
    expect(plan.deleteIds).toEqual(["clr"]);
    expect(plan.updated.map((t) => t.id).sort()).toEqual(["lend", "recv"]);
    expect(plan.updated.every((t) => t.debtClearingId === undefined)).toBe(true);
    expect([...plan.previous].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      diff,
      lend,
      receive,
    ]);
    expect(batchEditMessage("帳戶", plan)).toBe("已改 1 筆帳戶，並解除銷帳");
  });

  it("改收款的對象那一邊時整組解除，改到的那筆也拿掉標記", () => {
    const plan = planBatchAccountChange(["recv", "lend"], all, accounts, "card", NOW);
    expect(plan.deleteIds).toEqual(["clr"]);
    const byId = new Map(plan.updated.map((t) => [t.id, t]));
    expect(plan.updated).toHaveLength(2);
    expect(byId.get("recv")).toMatchObject({ accountId: "card" });
    expect(byId.get("lend")).toMatchObject({ accountId: "card" });
    expect(plan.updated.every((t) => t.debtClearingId === undefined)).toBe(true);
    // previous 前 updated.length 筆與 updated 同順序
    expect(plan.previous.slice(0, 2).map((t) => t.id)).toEqual(plan.updated.map((t) => t.id));
    expect(plan.previous.map((t) => t.id)).toContain("clr");
  });
});
