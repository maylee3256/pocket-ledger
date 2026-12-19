import { defaultReports } from "./customReport";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { createDexieSource, type LedgerDB } from "../fetcher/dexieSource";
import type { LedgerSource } from "../fetcher/LedgerSource";
import { LEDGER_BACKUP_FORMAT_VERSION, LEDGER_DB_NAME } from "../fetcher/ledgerSchema";
import { createMemorySource } from "../fetcher/memorySource";
import type { LedgerBackup } from "../interface/ledger";
import {
  backupFileName,
  formatBackupTime,
  parseBackupFile,
  serializeBackup,
  summarizeBackup,
} from "./backupFile";
import { BackupFormatError } from "./backupMigration";
import v1Fixture from "./fixtures/ledgerBackup.v1.json";
import { LedgerIntegrityError } from "./ledgerIntegrity";

const fixture = v1Fixture as unknown as LedgerBackup;

function emptyBackup(): LedgerBackup {
  return {
    formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
    exportedAt: 0,
    accounts: [],
    categories: [],
    transactions: [],
    projects: [],
    budgets: [],
    recurring: [],
    tags: [],
  };
}

describe("backupFileName", () => {
  it("用當地時間的 YYYYMMDD-HHmm", () => {
    expect(backupFileName(new Date(2026, 0, 5, 9, 7))).toBe(
      "pocket-ledger-backup-20260105-0907.json",
    );
  });
});

describe("parseBackupFile", () => {
  it("回傳原始物件與各類筆數摘要", () => {
    const parsed = parseBackupFile(JSON.stringify(fixture));
    expect(parsed.raw).toEqual(fixture);
    expect(parsed.fileFormatVersion).toBe(1);
    expect(parsed.summary).toEqual({
      formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
      exportedAt: fixture.exportedAt,
      counts: {
        accounts: fixture.accounts.length,
        categories: fixture.categories.length,
        transactions: fixture.transactions.length,
        projects: fixture.projects.length,
        // v4 預算改成方案，舊預算升級時清掉
        budgets: 0,
        recurring: fixture.recurring.length,
        // v1 沒有這兩個 table，升級後是空的
        tags: 0,
      },
    });
  });

  it("接受開頭有 BOM 的檔案", () => {
    expect(parseBackupFile(`﻿${serializeBackup(fixture)}`).summary.counts.accounts).toBe(
      fixture.accounts.length,
    );
  });

  it.each([
    ["空檔案", "", /空的/],
    ["非 JSON", "這不是 JSON", /不是有效的 JSON/],
    ["CSV 檔", "日期,金額\r\n2026-01-01,100", /不是有效的 JSON/],
    ["JSON 陣列", "[]", /不是備份物件/],
    ["缺版本號", JSON.stringify({ ...fixture, formatVersion: undefined }), /formatVersion/],
    [
      "版本太新",
      JSON.stringify({ ...fixture, formatVersion: LEDGER_BACKUP_FORMAT_VERSION + 1 }),
      /較新版本/,
    ],
    ["缺 table", JSON.stringify({ ...fixture, transactions: undefined }), /transactions/],
  ])("%s → BackupFormatError", (_label, text, message) => {
    expect(() => parseBackupFile(text)).toThrow(BackupFormatError);
    expect(() => parseBackupFile(text)).toThrow(message);
  });

  it("資料不合法（浮點金額）→ LedgerIntegrityError", () => {
    const bad = {
      ...fixture,
      transactions: [{ ...fixture.transactions[0], amount: 12.5 }],
    };
    expect(() => parseBackupFile(JSON.stringify(bad))).toThrow(LedgerIntegrityError);
    expect(() => parseBackupFile(JSON.stringify(bad))).toThrow(/整數最小單位/);
  });
});

describe("formatBackupTime", () => {
  it("沒有紀錄顯示尚未備份", () => {
    expect(formatBackupTime(null)).toBe("尚未備份");
    expect(formatBackupTime(new Date(2026, 11, 12, 8, 5).getTime())).toBe("2026/12/12 08:05");
  });
});

// D01 完成條件：清空後可完整還原
let dbCounter = 0;
const openedDbs: LedgerDB[] = [];
afterEach(async () => {
  await Promise.all(openedDbs.splice(0).map((db) => db.delete()));
});

const sources: [string, () => LedgerSource][] = [
  ["記憶體版", () => createMemorySource()],
  [
    "Dexie 版",
    () => {
      const source = createDexieSource({
        dbName: `${LEDGER_DB_NAME}-backup-file-${++dbCounter}`,
        dexieOptions: { indexedDB, IDBKeyRange },
      });
      openedDbs.push(source.db);
      return source;
    },
  ],
];

describe.each(sources)("清空後可完整還原（%s）", (_label, newSource) => {
  const snapshot = async (source: LedgerSource) => ({
    ...(await source.exportAll()),
    exportedAt: 0,
  });

  it("建立資料 → 匯出 → JSON 字串 → 清空 → 由字串還原，內容與原本相同", async () => {
    const source = newSource();
    await source.importAll(fixture);
    // 再透過一般寫入路徑加資料，確保不只是 fixture 原樣進出
    await source.saveAccount({
      id: "wallet",
      name: '電子錢包 "街口"',
      type: "e-wallet",
      currency: "TWD",
      initialBalance: 0,
      archived: true,
      sortOrder: 9,
    });
    await source.saveTransaction({
      id: "t-special",
      type: "expense",
      amount: 1999,
      accountId: "usd",
      categoryId: "lunch",
      date: "2026-12-31",
      note: '逗號, "引號"\n換行 🍜',
      createdAt: 1765500000001,
      updatedAt: 1765500000002,
    });
    const before = await snapshot(source);
    expect(before.transactions.length).toBeGreaterThan(fixture.transactions.length);

    const text = serializeBackup(await source.exportAll());

    await source.importAll(emptyBackup());
    expect(await snapshot(source)).toEqual(emptyBackup());

    const parsed = parseBackupFile(text);
    expect(parsed.summary.counts).toEqual(summarizeBackup(before).counts);
    await source.importAll(parsed.raw);
    expect(await snapshot(source)).toEqual(before);
  });

  it("還原失敗時原資料不變", async () => {
    const source = newSource();
    await source.importAll(fixture);
    const before = await snapshot(source);
    const tooNew = { ...fixture, formatVersion: LEDGER_BACKUP_FORMAT_VERSION + 1 };
    await expect(source.importAll(tooNew)).rejects.toThrow(BackupFormatError);
    expect(await snapshot(source)).toEqual(before);
  });
});

describe("分類顏色與自訂報表", () => {
  const empty = {
    formatVersion: 3,
    exportedAt: 0,
    accounts: [],
    categories: [
      { id: "c", name: "飲食", kind: "expense", color: "#ff0000", archived: false, sortOrder: 0 },
    ],
    transactions: [],
    projects: [],
    budgets: [],
    recurring: [],
    tags: [],
  } satisfies LedgerBackup;

  it("匯出再讀回，顏色與自訂報表都在", () => {
    const report = { ...defaultReports([], [])[0], id: "mine" };
    const parsed = parseBackupFile(serializeBackup({ ...empty, customReports: [report] }));
    expect(parsed.customReports).toEqual([report]);
    expect((parsed.raw as LedgerBackup).categories[0].color).toBe("#ff0000");
  });

  it("舊備份沒有自訂報表欄位", () => {
    expect(parseBackupFile(serializeBackup(empty)).customReports).toBeUndefined();
  });
});
