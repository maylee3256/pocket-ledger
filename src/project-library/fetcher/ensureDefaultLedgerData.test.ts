import { describe, expect, it } from "vitest";
import { buildDefaultCategories, DEFAULT_CASH_ACCOUNT_ID } from "../dataTransfer/defaultLedgerData";
import type { Account, Category } from "../interface/ledger";
import { ensureDefaultLedgerData } from "./ensureDefaultLedgerData";
import type { LedgerSource } from "./LedgerSource";
import { createMemorySource } from "./memorySource";
import { LEDGER_BACKUP_FORMAT_VERSION } from "./ledgerSchema";

const defaultCategoryCount = buildDefaultCategories().length;

async function counts(source: LedgerSource) {
  const [accounts, categories] = await Promise.all([
    source.listAccounts(),
    source.listCategories(),
  ]);
  return { accounts: accounts.length, categories: categories.length };
}

/** 模擬另一個分頁：同一份資料，但是不同的 source 物件，無法共用進行中的 Promise */
function anotherTab(source: LedgerSource): LedgerSource {
  return { ...source };
}

describe("ensureDefaultLedgerData", () => {
  it("空的資料庫會建立預設分類與現金帳戶", async () => {
    const source = createMemorySource();
    await expect(ensureDefaultLedgerData(source, "TWD")).resolves.toBe(true);

    expect(await counts(source)).toEqual({ accounts: 1, categories: defaultCategoryCount });
    const [cash] = await source.listAccounts();
    expect(cash).toMatchObject({ id: DEFAULT_CASH_ACCOUNT_ID, name: "現金", currency: "TWD" });
  });

  it("連續跑兩次不重複建立，第二次回傳 false", async () => {
    const source = createMemorySource();
    await ensureDefaultLedgerData(source, "TWD");
    await expect(ensureDefaultLedgerData(source, "TWD")).resolves.toBe(false);
    expect(await counts(source)).toEqual({ accounts: 1, categories: defaultCategoryCount });
  });

  it("同一個 source 並行跑兩次（StrictMode）只建立一份", async () => {
    const source = createMemorySource();
    const results = await Promise.all([
      ensureDefaultLedgerData(source, "TWD"),
      ensureDefaultLedgerData(source, "TWD"),
    ]);
    expect(results).toEqual([true, true]);
    expect(await counts(source)).toEqual({ accounts: 1, categories: defaultCategoryCount });
  });

  it("兩個分頁同時第一次開啟，固定 id 讓資料仍只有一份", async () => {
    const source = createMemorySource();
    await Promise.all([
      ensureDefaultLedgerData(source, "TWD"),
      ensureDefaultLedgerData(anotherTab(source), "TWD"),
    ]);
    expect(await counts(source)).toEqual({ accounts: 1, categories: defaultCategoryCount });
  });

  it("已有資料時不動：封存、改名過的預設資料不會被還原", async () => {
    const source = createMemorySource();
    await ensureDefaultLedgerData(source, "TWD");
    const [cash] = await source.listAccounts();
    await source.saveAccount({ ...cash, name: "錢包", archived: true });
    const [firstCategory] = await source.listCategories();
    await source.saveCategory({ ...firstCategory, name: "吃飯", archived: true });
    const before = await source.exportAll();

    await expect(ensureDefaultLedgerData(source, "TWD")).resolves.toBe(false);
    const after = await source.exportAll();
    expect(after.accounts).toEqual(before.accounts);
    expect(after.categories).toEqual(before.categories);
  });

  it("只有使用者自己的帳戶或分類時也不建立", async () => {
    const own: Account = {
      id: "acc-1",
      name: "銀行",
      type: "bank",
      currency: "TWD",
      initialBalance: 0,
      archived: false,
      sortOrder: 0,
    };
    const ownCategory: Category = {
      id: "cat-1",
      name: "寵物",
      kind: "expense",
      archived: false,
      sortOrder: 0,
    };
    const empty = {
      formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
      exportedAt: 0,
      accounts: [],
      categories: [],
      transactions: [],
      projects: [],
      budgets: [],
      recurring: [],
      tags: [],
      templates: [],
    };

    const withAccount = createMemorySource({ ...empty, accounts: [own] });
    await expect(ensureDefaultLedgerData(withAccount, "TWD")).resolves.toBe(false);
    expect(await counts(withAccount)).toEqual({ accounts: 1, categories: 0 });

    const withCategory = createMemorySource({ ...empty, categories: [ownCategory] });
    await expect(ensureDefaultLedgerData(withCategory, "TWD")).resolves.toBe(false);
    expect(await counts(withCategory)).toEqual({ accounts: 0, categories: 1 });
  });

  it("清空資料庫（還原成空備份）後再跑會重建", async () => {
    const source = createMemorySource();
    await ensureDefaultLedgerData(source, "TWD");
    const backup = await source.exportAll();
    await source.importAll({ ...backup, accounts: [], categories: [] });
    expect(await counts(source)).toEqual({ accounts: 0, categories: 0 });

    await expect(ensureDefaultLedgerData(source, "TWD")).resolves.toBe(true);
    expect(await counts(source)).toEqual({ accounts: 1, categories: defaultCategoryCount });
  });
});
