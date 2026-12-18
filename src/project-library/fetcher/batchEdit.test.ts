import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BatchEditError } from "../dataTransfer/batchEdit";
import { accountBalances } from "../dataTransfer/balance";
import { LedgerIntegrityError } from "../dataTransfer/ledgerIntegrity";
import type { Account, Category, Transaction } from "../interface/ledger";
import { batchChangeAccount, batchChangeCategory, batchDeleteTransactions } from "./batchEdit";
import { createDexieSource, type LedgerDB } from "./dexieSource";
import type { LedgerSource } from "./LedgerSource";
import { LEDGER_DB_NAME } from "./ledgerSchema";
import { createMemorySource } from "./memorySource";
import { restoreDeletedTransactions } from "./transactionDeletion";

/**
 * L05 完成條件「批次操作在單一資料庫交易內完成」：
 * 每種批次操作只呼叫一次 saveTransactions（Dexie 版是單一 rw 交易）、
 * 任一筆不合法整批不寫（資料不變）、改帳戶時手續費跟著轉帳的轉出帳戶走。
 * 記憶體版與 Dexie 版（fake-indexeddb）各跑一次。
 */

const NOW = 1_800_000_000_000;

const account = (id: string, overrides: Partial<Account> = {}): Account => ({
  id,
  name: id,
  type: "cash",
  currency: "TWD",
  initialBalance: 1000,
  archived: false,
  sortOrder: 0,
  ...overrides,
});

const category = (id: string, kind: Category["kind"] = "expense"): Category => ({
  id,
  name: id,
  kind,
  archived: false,
  sortOrder: 0,
});

const tx = (overrides: Partial<Transaction>): Transaction => ({
  id: "t",
  type: "expense",
  amount: 100,
  accountId: "cash",
  categoryId: "food",
  date: "2026-12-05",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
  ...overrides,
});

const lunch = tx({ id: "lunch", amount: 120, note: "便當" });
const coffee = tx({ id: "coffee", amount: 60, categoryId: "drink" });
const salary = tx({ id: "salary", type: "income", amount: 50_000, categoryId: "pay" });
const transfer = tx({
  id: "x1",
  type: "transfer",
  amount: 3000,
  accountId: "bank",
  toAccountId: "cash",
  categoryId: undefined,
});
const fee = tx({
  id: "x1-fee",
  amount: 15,
  accountId: "bank",
  categoryId: "fee",
  note: "轉帳手續費",
  feeForTransferId: "x1",
});

/** 數 saveTransactions 被呼叫幾次、每次寫了什麼 */
function countingSource(inner: LedgerSource) {
  const calls: Parameters<LedgerSource["saveTransactions"]>[] = [];
  const source: LedgerSource = {
    ...inner,
    saveTransactions: (...args) => {
      calls.push(args);
      return inner.saveTransactions(...args);
    },
  };
  return { source, calls };
}

let dbCounter = 0;
const opened: LedgerDB[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.delete()));
});

function newDexie() {
  const source = createDexieSource({
    dbName: `${LEDGER_DB_NAME}-batch-${++dbCounter}`,
    dexieOptions: { indexedDB, IDBKeyRange },
  });
  opened.push(source.db);
  return source;
}

const factories: [string, () => LedgerSource][] = [
  ["記憶體版", () => createMemorySource()],
  ["Dexie 版（fake-indexeddb）", newDexie],
];

describe.each(factories)("批次編輯（L05）：%s", (_name, factory) => {
  let inner: LedgerSource;
  let source: LedgerSource;
  let calls: Parameters<LedgerSource["saveTransactions"]>[];

  beforeEach(async () => {
    inner = factory();
    for (const a of [
      account("cash"),
      account("bank", { initialBalance: 10_000 }),
      account("card", { type: "credit", initialBalance: 0 }),
      account("usd", { currency: "USD", initialBalance: 0 }),
      account("closed", { archived: true }),
    ]) {
      await inner.saveAccount(a);
    }
    for (const c of [
      category("food"),
      category("drink"),
      category("fee"),
      category("pay", "income"),
    ]) {
      await inner.saveCategory(c);
    }
    await inner.saveTransactions([lunch, coffee, salary, transfer, fee]);
    ({ source, calls } = countingSource(inner));
  });

  const all = () => inner.listTransactions();
  const byId = async (id: string) => (await all()).find((t) => t.id === id);

  it("改分類：一次寫入；轉帳、收入略過；復原寫回原樣", async () => {
    const before = await all();
    const plan = await batchChangeCategory(
      source,
      ["lunch", "coffee", "salary", "x1"],
      "drink",
      NOW,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0][0].map((t) => t.id)).toEqual(["lunch"]);
    expect(await byId("lunch")).toEqual({ ...lunch, categoryId: "drink", updatedAt: NOW });
    expect(plan.skipped.map((s) => s.reason)).toEqual(["unchanged", "kind-mismatch", "transfer"]);

    await restoreDeletedTransactions(inner, { transactions: plan.previous });
    expect(await all()).toEqual(before);
  });

  it("改帳戶：一次寫入，手續費跟著轉帳的轉出帳戶，轉入帳戶不動", async () => {
    const plan = await batchChangeAccount(source, ["lunch", "x1"], "card", NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0][0].map((t) => t.id).sort()).toEqual(["lunch", "x1", "x1-fee"]);
    expect(await byId("x1")).toEqual({ ...transfer, accountId: "card", updatedAt: NOW });
    expect(await byId("x1-fee")).toEqual({ ...fee, accountId: "card", updatedAt: NOW });
    expect(plan.changedCount).toBe(2);

    const balances = accountBalances(await inner.listAccounts(), await all());
    // 銀行不再出轉帳與手續費；信用卡扣午餐 + 轉帳 + 手續費；現金照樣收到轉帳
    expect(balances.get("bank")).toBe(10_000);
    expect(balances.get("card")).toBe(-(120 + 3000 + 15));
    expect(balances.get("cash")).toBe(1000 - 60 + 50_000 + 3000);
  });

  it("改帳戶：換到不同幣別、轉出會等於轉入的全部略過時不寫入", async () => {
    const before = await all();
    const usd = await batchChangeAccount(source, ["lunch", "x1"], "usd", NOW);
    expect(usd.skipped.map((s) => s.reason)).toEqual(["currency-mismatch", "currency-mismatch"]);
    const same = await batchChangeAccount(source, ["x1"], "cash", NOW);
    expect(same.skipped.map((s) => s.reason)).toEqual(["same-as-to-account"]);
    expect(calls).toHaveLength(0);
    expect(await all()).toEqual(before);
  });

  it("目標分類／帳戶不合法：整批不寫入，資料不變", async () => {
    const before = await all();
    await expect(batchChangeCategory(source, ["lunch"], "missing")).rejects.toThrow(BatchEditError);
    await expect(batchChangeAccount(source, ["lunch", "x1"], "closed")).rejects.toThrow(
      BatchEditError,
    );
    expect(calls).toHaveLength(0);
    expect(await all()).toEqual(before);
  });

  it("刪除：一次寫入，轉帳連同手續費；復原一次寫回", async () => {
    const before = await all();
    const plan = await batchDeleteTransactions(source, ["lunch", "x1", "gone"]);
    expect(calls).toEqual([[[], { deleteIds: ["lunch", "x1", "x1-fee"] }]]);
    expect((await all()).map((t) => t.id).sort()).toEqual(["coffee", "salary"]);
    expect(plan.skipped).toEqual([{ id: "gone", reason: "missing" }]);

    await restoreDeletedTransactions(source, { transactions: plan.removed });
    expect(calls).toHaveLength(2);
    expect(await all()).toEqual(before);
  });

  it("改帳戶（X08）：差額搬離對象帳戶時解除銷帳，差額同一次刪除；復原寫回原樣", async () => {
    await inner.saveAccount(account("amy", { type: "debt", initialBalance: 0 }));
    const lend = tx({
      id: "lend",
      type: "transfer",
      amount: 1000,
      accountId: "bank",
      toAccountId: "amy",
      categoryId: undefined,
      debtClearingId: "clr",
    });
    const diff = tx({ id: "clr", accountId: "amy", amount: 1000, debtClearingId: "clr" });
    await inner.saveTransactions([lend, diff]);
    const before = await all();
    calls.length = 0;

    const plan = await batchChangeAccount(source, ["clr"], "cash", NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({ deleteIds: ["clr"] });
    expect(await byId("clr")).toBeUndefined();
    expect((await byId("lend"))?.debtClearingId).toBeUndefined();

    await restoreDeletedTransactions(inner, { transactions: plan.previous });
    expect(await all()).toEqual(before);
  });
});

describe("批次編輯（L05）：資料庫裡有一筆不合法的舊資料", () => {
  it("Dexie 版：整批拒絕，其他筆也不會被改", async () => {
    const dexie = newDexie();
    await dexie.saveAccount(account("cash"));
    await dexie.saveAccount(account("card"));
    await dexie.saveCategory(category("food"));
    await dexie.saveCategory(category("drink"));
    await dexie.saveTransactions([lunch, coffee]);
    // 繞過入口檢查直接寫進 IndexedDB，模擬舊版留下的浮點金額
    const broken = tx({ id: "broken", amount: 10.5 });
    await dexie.db.transactions.put(broken);
    const before = await dexie.listTransactions();

    await expect(
      batchChangeCategory(dexie, ["lunch", "broken", "coffee"], "drink", NOW),
    ).rejects.toThrow(LedgerIntegrityError);
    await expect(batchChangeAccount(dexie, ["lunch", "broken"], "card", NOW)).rejects.toThrow(
      LedgerIntegrityError,
    );
    expect(await dexie.listTransactions()).toEqual(before);
  });
});
