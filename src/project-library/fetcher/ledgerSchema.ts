import type { Transaction as DexieTransaction } from "dexie";

/**
 * IndexedDB schema 與版本號集中在這裡。
 * 改 schema 時：在 LEDGER_DB_SCHEMAS 尾端加一個新版本（不要改舊的），
 * 需要搬資料就寫 upgrade（F05）。Dexie 會依序跑完所有版本。
 */

export const LEDGER_DB_NAME = "pocket-ledger";

/** 備份檔 LedgerBackup.formatVersion 的目前版本；跟 DB 版本分開，因為備份檔格式不一定隨索引變動 */
export const LEDGER_BACKUP_FORMAT_VERSION = 1;

export const LEDGER_TABLES = [
  "accounts",
  "categories",
  "transactions",
  "projects",
  "budgets",
  "recurring",
] as const;

export type LedgerTableName = (typeof LEDGER_TABLES)[number];

export interface LedgerDbSchema {
  version: number;
  /** Dexie stores 語法：第一個是主鍵，其餘是索引；null 代表刪除該 table */
  stores: Partial<Record<LedgerTableName, string | null>>;
  upgrade?: (tx: DexieTransaction) => Promise<void> | void;
}

export const LEDGER_DB_SCHEMAS: readonly LedgerDbSchema[] = [
  {
    version: 1,
    stores: {
      accounts: "id, sortOrder",
      categories: "id, kind, parentId, sortOrder",
      // date 用於期間查詢；accountId / toAccountId 給帳戶明細；categoryId、projectId 給報表
      transactions: "id, date, accountId, toAccountId, categoryId, projectId",
      projects: "id",
      budgets: "id",
      recurring: "id, nextDate",
    },
  },
];

export const LEDGER_DB_VERSION = LEDGER_DB_SCHEMAS[LEDGER_DB_SCHEMAS.length - 1].version;
