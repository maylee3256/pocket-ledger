import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { createDexieSource, LedgerDB } from "./dexieSource";
import { runLedgerSourceContract } from "./ledgerSource.contract";
import { LEDGER_DB_NAME, LEDGER_DB_VERSION, LEDGER_TABLES } from "./ledgerSchema";

// 每個測試用獨立的資料庫名稱，結束後刪掉，測試之間不互相污染
let counter = 0;
const opened: LedgerDB[] = [];

function newSource() {
  const source = createDexieSource({
    dbName: `${LEDGER_DB_NAME}-test-${++counter}`,
    dexieOptions: { indexedDB, IDBKeyRange },
  });
  opened.push(source.db);
  return source;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.delete()));
});

runLedgerSourceContract("Dexie 版（fake-indexeddb）", newSource);

describe("Dexie schema", () => {
  it("開啟後的版本與 table 跟 ledgerSchema 一致", async () => {
    const { db } = newSource();
    await db.open();
    expect(db.verno).toBe(LEDGER_DB_VERSION);
    expect(db.tables.map((t) => t.name).sort()).toEqual([...LEDGER_TABLES].sort());
  });

  it("資料在重新開啟資料庫後仍在", async () => {
    const name = `${LEDGER_DB_NAME}-reopen`;
    const options = { dbName: name, dexieOptions: { indexedDB, IDBKeyRange } };
    const first = createDexieSource(options);
    await first.saveTransaction({
      id: "t1",
      type: "expense",
      amount: 100,
      accountId: "cash",
      date: "2026-12-12",
      createdAt: 1,
      updatedAt: 1,
    });
    first.db.close();

    const second = createDexieSource(options);
    opened.push(second.db);
    expect((await second.listTransactions()).map((t) => t.id)).toEqual(["t1"]);
  });
});

describe("Dexie 一次寫入多筆（T03）", () => {
  it("寫到一半失敗時整個回滾：不會只有轉帳沒有手續費，舊資料也沒被刪", async () => {
    const source = newSource();
    const base = {
      type: "expense" as const,
      accountId: "cash",
      date: "2026-12-12",
      createdAt: 1,
      updatedAt: 1,
    };
    await source.saveTransaction({ ...base, id: "old-fee", amount: 10 });

    const fail = (_key: unknown, obj: { id: string }) => {
      if (obj.id === "x1-fee") throw new Error("模擬寫入失敗");
    };
    source.db.transactions.hook("creating", fail);
    await expect(
      source.saveTransactions(
        [
          { ...base, id: "x1", type: "transfer", toAccountId: "bank", amount: 1000 },
          { ...base, id: "x1-fee", amount: 15, feeForTransferId: "x1" },
        ],
        { deleteIds: ["old-fee"] },
      ),
    ).rejects.toThrow("模擬寫入失敗");
    source.db.transactions.hook("creating").unsubscribe(fail);

    expect((await source.listTransactions()).map((t) => t.id)).toEqual(["old-fee"]);
  });
});

describe("Dexie 分類合併", () => {
  it("中途寫入失敗時整個回滾：交易、分類、週期規則都不變", async () => {
    const source = newSource();
    await source.importAll({
      formatVersion: 1,
      exportedAt: 0,
      accounts: [],
      categories: [
        { id: "a", name: "A", kind: "expense", archived: false, sortOrder: 0 },
        { id: "b", name: "B", kind: "expense", archived: false, sortOrder: 1 },
      ],
      transactions: [
        {
          id: "t1",
          type: "expense",
          amount: 100,
          accountId: "cash",
          categoryId: "a",
          date: "2026-12-12",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      projects: [],
      budgets: [],
      recurring: [
        {
          id: "r1",
          frequency: "monthly",
          interval: 1,
          nextDate: "2027-01-01",
          template: { type: "expense", amount: 100, accountId: "cash", categoryId: "a" },
        },
      ],
    });
    const before = { ...(await source.exportAll()), exportedAt: 0 };

    // 交易已改完、正要封存 A 時失敗
    const fail = () => {
      throw new Error("模擬寫入失敗");
    };
    source.db.categories.hook("updating", fail);
    await expect(source.mergeCategory("a", "b")).rejects.toThrow("模擬寫入失敗");
    source.db.categories.hook("updating").unsubscribe(fail);

    expect({ ...(await source.exportAll()), exportedAt: 0 }).toEqual(before);
    expect(await source.countCategoryTransactions("a")).toBe(1);
  });
});
