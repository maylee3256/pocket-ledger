import Dexie from "dexie";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "../interface/ledger";
import { LedgerDB } from "./dexieSource";
import {
  LEDGER_DB_NAME,
  LEDGER_DB_SCHEMAS,
  LEDGER_DB_VERSION,
  LEDGER_TABLES,
  type LedgerDbSchema,
} from "./ledgerSchema";

const dexieOptions = { indexedDB, IDBKeyRange };
let counter = 0;
const dbNames: string[] = [];

function newDbName() {
  const name = `${LEDGER_DB_NAME}-schema-test-${++counter}`;
  dbNames.push(name);
  return name;
}

afterEach(async () => {
  // 靜態的 Dexie.delete 會用全域 indexedDB，所以建一個帶 fake-indexeddb 的實例來刪
  await Promise.all(dbNames.splice(0).map((name) => new Dexie(name, dexieOptions).delete()));
});

const expense = (id: string, overrides: Partial<Transaction> = {}): Transaction => ({
  id,
  type: "expense",
  amount: 100,
  accountId: "cash",
  date: "2026-12-12",
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

describe("LEDGER_DB_SCHEMAS", () => {
  it("版本從 1 開始嚴格遞增，LEDGER_DB_VERSION 取最後一個", () => {
    const versions = LEDGER_DB_SCHEMAS.map((s) => s.version);
    expect(versions[0]).toBe(1);
    versions.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(versions[i]));
    expect(LEDGER_DB_VERSION).toBe(versions[versions.length - 1]);
  });

  it("各版本合起來建立所有 table，只刪掉記帳範本表", () => {
    const tables = new Set<string>();
    for (const schema of LEDGER_DB_SCHEMAS) {
      for (const [table, spec] of Object.entries(schema.stores)) {
        if (spec !== null) tables.add(table);
        else {
          expect(table).toBe("templates");
          tables.delete(table);
        }
      }
    }
    expect([...tables].sort()).toEqual([...LEDGER_TABLES].sort());
  });
});

describe("正式 v1 → v2（T06 標籤、T09 記帳範本）", () => {
  it("v1 資料庫以目前版本開啟：交易保留、多出 tags 表、tagIds 索引可查", async () => {
    const name = newDbName();
    const oldDb = new LedgerDB(name, dexieOptions, [LEDGER_DB_SCHEMAS[0]]);
    await oldDb.transactions.bulkPut([expense("t1"), expense("t2", { amount: 250 })]);
    oldDb.close();

    const db = new LedgerDB(name, dexieOptions);
    await db.open();
    expect(db.verno).toBe(LEDGER_DB_VERSION);
    expect(db.tables.map((t) => t.name).sort()).toEqual([...LEDGER_TABLES].sort());
    const txs = await db.transactions.toArray();
    expect(txs.map((t) => [t.id, t.amount, t.tagIds])).toEqual([
      ["t1", 100, undefined],
      ["t2", 250, undefined],
    ]);
    expect(await db.tags.count()).toBe(0);

    await db.transactions.put(expense("t3", { tagIds: ["a", "b"] }));
    expect((await db.transactions.where("tagIds").equals("b").toArray()).map((t) => t.id)).toEqual([
      "t3",
    ]);
    db.close();
  });
});

describe("正式 v2 → v3（移除記帳範本）", () => {
  it("刪掉 templates 表與資料，其他資料保留", async () => {
    const name = newDbName();
    const oldDb = new LedgerDB(name, dexieOptions, LEDGER_DB_SCHEMAS.slice(0, 2));
    await oldDb.open();
    await oldDb.table("templates").put({ id: "tpl", name: "早餐", sortOrder: 0 });
    await oldDb.transactions.put(expense("t1", { tagIds: ["a"] }));
    oldDb.close();

    const db = new LedgerDB(name, dexieOptions);
    await db.open();
    expect(db.verno).toBe(LEDGER_DB_VERSION);
    expect(db.backendDB().objectStoreNames.contains("templates")).toBe(false);
    expect((await db.transactions.toArray()).map((t) => t.id)).toEqual(["t1"]);
    db.close();
  });
});

describe("正式 v3 → v4（預算改成預算方案）", () => {
  it("清掉舊的單一範圍預算，其他資料保留", async () => {
    const name = newDbName();
    const oldDb = new LedgerDB(name, dexieOptions, LEDGER_DB_SCHEMAS.slice(0, 3));
    await oldDb.open();
    await oldDb
      .table("budgets")
      .put({ id: "b1", name: "餐費", period: "monthly", limit: 8000, categoryIds: ["food"] });
    await oldDb.transactions.put(expense("t1"));
    oldDb.close();

    const db = new LedgerDB(name, dexieOptions);
    await db.open();
    expect(db.verno).toBe(4);
    expect(await db.budgets.count()).toBe(0);
    expect((await db.transactions.toArray()).map((t) => t.id)).toEqual(["t1"]);
    db.close();
  });
});

describe("Dexie 版本升級（測試專用的模擬 v2）", () => {
  // 只拿正式的 v1 來模擬一次有 upgrade 的變更：v2 幫交易加 time 索引，並替舊資料補 time
  const v1 = LEDGER_DB_SCHEMAS[0];
  const upgradeSpy = vi.fn();
  const v2: LedgerDbSchema = {
    version: 2,
    stores: { transactions: "id, date, time, accountId, toAccountId, categoryId, projectId" },
    upgrade: async (tx) => {
      upgradeSpy();
      await tx
        .table("transactions")
        .toCollection()
        .modify((t: Transaction & { time?: string }) => {
          t.time ??= "00:00";
        });
    },
  };

  it("用 v1 建立並寫入的資料庫，以 v2 開啟後資料仍在且 upgrade 有執行", async () => {
    const name = newDbName();
    upgradeSpy.mockClear();

    const oldDb = new LedgerDB(name, dexieOptions, [v1]);
    await oldDb.accounts.put({
      id: "cash",
      name: "現金",
      type: "cash",
      currency: "TWD",
      initialBalance: 1000,
      archived: false,
      sortOrder: 0,
    });
    await oldDb.transactions.bulkPut([expense("t1"), expense("t2", { amount: 250 })]);
    expect(oldDb.verno).toBe(1);
    oldDb.close();

    const newDb = new LedgerDB(name, dexieOptions, [v1, v2]);
    await newDb.open();
    expect(newDb.verno).toBe(2);
    expect(upgradeSpy).toHaveBeenCalledTimes(1);

    // 沒在 v2 列出的 table 照舊保留
    expect(await newDb.accounts.toArray()).toHaveLength(1);
    const txs = (await newDb.transactions.toArray()) as (Transaction & { time?: string })[];
    expect(txs.map((t) => [t.id, t.amount, t.time])).toEqual([
      ["t1", 100, "00:00"],
      ["t2", 250, "00:00"],
    ]);
    // 新索引可用
    expect(await newDb.transactions.where("time").equals("00:00").count()).toBe(2);

    // 再開一次不會重跑 upgrade
    newDb.close();
    const reopened = new LedgerDB(name, dexieOptions, [v1, v2]);
    await reopened.open();
    expect(upgradeSpy).toHaveBeenCalledTimes(1);
    reopened.close();
  });

  it("全新安裝直接建到 v2，不跑 upgrade", async () => {
    upgradeSpy.mockClear();
    const db = new LedgerDB(newDbName(), dexieOptions, [v1, v2]);
    await db.open();
    expect(db.verno).toBe(2);
    expect(upgradeSpy).not.toHaveBeenCalled();
    db.close();
  });
});
