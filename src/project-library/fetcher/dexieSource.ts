import Dexie, { type DexieOptions, type EntityTable } from "dexie";
import {
  assertValidAccount,
  assertValidBackup,
  assertValidTransaction,
} from "../dataTransfer/ledgerIntegrity";
import { migrateBackup } from "../dataTransfer/backupMigration";
import { assertCanDeleteCategory } from "../dataTransfer/categories";
import { compareBySortOrder, filterAndSortTransactions } from "../dataTransfer/transactionQuery";
import type {
  Account,
  Budget,
  Category,
  LedgerBackup,
  Project,
  RecurringRule,
  Transaction,
} from "../interface/ledger";
import type { LedgerSource, TransactionQuery } from "./LedgerSource";
import {
  LEDGER_BACKUP_FORMAT_VERSION,
  LEDGER_DB_NAME,
  LEDGER_DB_SCHEMAS,
  LEDGER_TABLES,
  type LedgerDbSchema,
} from "./ledgerSchema";

/** Dexie 資料庫本體；schema 定義在 ledgerSchema.ts */
export class LedgerDB extends Dexie {
  accounts!: EntityTable<Account, "id">;
  categories!: EntityTable<Category, "id">;
  transactions!: EntityTable<Transaction, "id">;
  projects!: EntityTable<Project, "id">;
  budgets!: EntityTable<Budget, "id">;
  recurring!: EntityTable<RecurringRule, "id">;

  /** schemas 只給測試模擬版本升級用；正式一律用 LEDGER_DB_SCHEMAS */
  constructor(
    name: string = LEDGER_DB_NAME,
    options?: DexieOptions,
    schemas: readonly LedgerDbSchema[] = LEDGER_DB_SCHEMAS,
  ) {
    super(name, options);
    for (const schema of schemas) {
      const version = this.version(schema.version).stores(schema.stores);
      if (schema.upgrade) version.upgrade(schema.upgrade);
    }
  }
}

export interface DexieSourceOptions {
  /** 測試用：每個測試給不同名稱，避免互相污染 */
  dbName?: string;
  /** 測試用：注入 fake-indexeddb 的 indexedDB / IDBKeyRange */
  dexieOptions?: DexieOptions;
}

/**
 * IndexedDB 版 LedgerSource。Dexie 在第一次查詢時才開啟資料庫，
 * 所以在 SSR / 靜態輸出階段 import 這支檔案不會碰到 indexedDB。
 */
export function createDexieSource(
  options: DexieSourceOptions = {},
): LedgerSource & { db: LedgerDB } {
  const db = new LedgerDB(options.dbName, options.dexieOptions);

  return {
    db,

    async listAccounts() {
      return (await db.accounts.toArray()).sort(compareBySortOrder);
    },
    async saveAccount(account) {
      assertValidAccount(account);
      await db.accounts.put(account);
    },

    async listCategories() {
      return (await db.categories.toArray()).sort(compareBySortOrder);
    },
    async saveCategory(category) {
      await db.categories.put(category);
    },
    async countCategoryTransactions(categoryId) {
      return db.transactions.where("categoryId").equals(categoryId).count();
    },
    async deleteCategory(id) {
      // 檢查與刪除放同一個讀寫交易，避免檢查完、刪除前剛好有交易寫入這個分類
      await db.transaction("rw", [db.categories, db.transactions], async () => {
        assertCanDeleteCategory(id, {
          transactionCount: await db.transactions.where("categoryId").equals(id).count(),
          childCount: await db.categories.where("parentId").equals(id).count(),
        });
        await db.categories.delete(id);
      });
    },

    async listTransactions(query?: TransactionQuery) {
      // 有期間就先用 date 索引縮小範圍，其餘條件交給共用的純函式
      const rows =
        query?.from || query?.to
          ? await db.transactions
              .where("date")
              .between(query.from ?? Dexie.minKey, query.to ?? Dexie.maxKey, true, true)
              .toArray()
          : await db.transactions.toArray();
      return filterAndSortTransactions(rows, query);
    },
    async saveTransaction(tx) {
      assertValidTransaction(tx);
      await db.transactions.put(tx);
    },
    async deleteTransaction(id) {
      await db.transactions.delete(id);
    },

    async exportAll(): Promise<LedgerBackup> {
      // 同一個唯讀交易內讀完，避免匯出到一半有寫入造成不一致
      return db.transaction("r", [...LEDGER_TABLES], async () => ({
        formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
        exportedAt: Date.now(),
        accounts: (await db.accounts.toArray()).sort(compareBySortOrder),
        categories: (await db.categories.toArray()).sort(compareBySortOrder),
        transactions: filterAndSortTransactions(await db.transactions.toArray()),
        projects: await db.projects.toArray(),
        budgets: await db.budgets.toArray(),
        recurring: await db.recurring.toArray(),
      }));
    },
    async importAll(input) {
      // 舊版備份先升到目前格式，再整份驗證；任一步失敗都不會動到現有資料
      const backup = migrateBackup(input);
      assertValidBackup(backup);
      // 清空與寫入在同一個交易：中途失敗會整個回滾，不會只剩半份資料
      await db.transaction("rw", [...LEDGER_TABLES], async () => {
        await Promise.all(LEDGER_TABLES.map((name) => db.table(name).clear()));
        await Promise.all([
          db.accounts.bulkPut(backup.accounts),
          db.categories.bulkPut(backup.categories),
          db.transactions.bulkPut(backup.transactions),
          db.projects.bulkPut(backup.projects),
          db.budgets.bulkPut(backup.budgets),
          db.recurring.bulkPut(backup.recurring),
        ]);
      });
    },
  };
}
