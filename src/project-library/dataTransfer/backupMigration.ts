import { LEDGER_BACKUP_FORMAT_VERSION, LEDGER_TABLES } from "../fetcher/ledgerSchema";
import type { LedgerBackup } from "../interface/ledger";
import { LedgerIntegrityError } from "./ledgerIntegrity";

/**
 * 備份檔（LedgerBackup）的格式升級。
 *
 * 備份檔可能是很久以前匯出的，欄位結構跟現在不同，所以還原時一律先經過 migrateBackup：
 * 從檔案的 formatVersion 開始，依序套用 vN → vN+1 的升級函式，直到目前版本，
 * 之後才交給 assertValidBackup 驗證、寫入資料庫。
 *
 * 新增一版格式時（步驟總表見 ledgerSchema.ts 開頭）：
 * 1. ledgerSchema.ts 的 LEDGER_BACKUP_FORMAT_VERSION 加 1。
 * 2. 在 LEDGER_BACKUP_MIGRATIONS 尾端加一筆 { from: 舊版號, migrate }，不要改舊的。
 * 3. 把目前版本的匯出檔存成 fixtures/ledgerBackup.v<新版>.json；舊的 fixture 保留，
 *    backupMigration.test.ts 會檢查每個舊 fixture 都能升到最新版。
 */

/** 備份是從 JSON 讀進來的，升級過程中結構還不確定，只當成一般物件處理 */
export type RawBackup = Record<string, unknown>;

export interface BackupMigration {
  /** 輸入的版本；輸出會被標成 from + 1 */
  from: number;
  /**
   * 純函式：回傳新物件，不改動輸入（runner 也會先複製一份當保險）。
   * 不用自己改 formatVersion，runner 會設定。
   */
  migrate: (backup: RawBackup) => RawBackup;
}

/**
 * v1 → v2（T06 標籤、T09 記帳範本）：多了 tags、templates 兩個 table。
 * v1 的交易沒有 tagIds，就是沒有標籤，不必改；只補兩個空陣列，assertBackupShape 才不會因缺 table 拒絕。
 * 已經有（例如手動編過的檔案）就保留。
 */
export function migrateBackupV1ToV2(backup: RawBackup): RawBackup {
  return {
    ...backup,
    tags: backup.tags ?? [],
    templates: backup.templates ?? [],
  };
}

/** v2 → v3：移除記帳範本功能，丟掉舊備份裡的 templates */
export function migrateBackupV2ToV3(backup: RawBackup): RawBackup {
  const next = { ...backup };
  delete next.templates;
  return next;
}

/**
 * v3 → v4：預算改成「預算方案」（Budget 結構改變），舊的單一範圍預算依需求丟掉，使用者重新設定。
 * 跟 Dexie v4 的 upgrade 做同一件事。
 */
export function migrateBackupV3ToV4(backup: RawBackup): RawBackup {
  return { ...backup, budgets: [] };
}

/** 正式的升級鏈；只能在尾端加 */
export const LEDGER_BACKUP_MIGRATIONS: readonly BackupMigration[] = [
  { from: 1, migrate: migrateBackupV1ToV2 },
  { from: 2, migrate: migrateBackupV2ToV3 },
  { from: 3, migrate: migrateBackupV3ToV4 },
];

/** 備份檔格式不對（版本太新、缺版本號、缺 table）時丟出；是 LedgerIntegrityError 的一種，呼叫端可一起處理 */
export class BackupFormatError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "BackupFormatError";
  }
}

export interface MigrateBackupOptions {
  /** 測試用：換成模擬的升級鏈 */
  migrations?: readonly BackupMigration[];
  /** 測試用：搭配 migrations 指定目前版本 */
  currentVersion?: number;
}

/**
 * 把任何版本的備份升到目前版本。不改動輸入；回傳的是新物件。
 * 只檢查頂層結構（版本號、各 table 是陣列），每筆資料的內容交給 assertValidBackup。
 */
export function migrateBackup(input: unknown, options: MigrateBackupOptions = {}): LedgerBackup {
  const migrations = options.migrations ?? LEDGER_BACKUP_MIGRATIONS;
  const currentVersion = options.currentVersion ?? LEDGER_BACKUP_FORMAT_VERSION;

  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new BackupFormatError("備份檔格式不正確：內容不是備份物件");
  }
  const version = (input as RawBackup).formatVersion;
  if (version === undefined) {
    throw new BackupFormatError("備份檔缺少 formatVersion，無法判斷版本");
  }
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    throw new BackupFormatError(`備份檔的 formatVersion 不合法：${JSON.stringify(version)}`);
  }
  if (version > currentVersion) {
    throw new BackupFormatError(
      `這份備份來自較新版本的 App（格式 v${version}），目前只支援到 v${currentVersion}，請先更新 App 再還原`,
    );
  }

  // 先複製一份：即使某個升級函式不小心改了輸入，呼叫端手上的物件也不受影響
  let backup: RawBackup = structuredClone(input as RawBackup);
  for (let from = version; from < currentVersion; from++) {
    const step = migrations.find((m) => m.from === from);
    if (!step) {
      throw new BackupFormatError(`缺少 v${from} → v${from + 1} 的備份升級函式`);
    }
    backup = { ...step.migrate(backup), formatVersion: from + 1 };
  }

  assertBackupShape(backup);
  return backup;
}

function assertBackupShape(backup: RawBackup): asserts backup is RawBackup & LedgerBackup {
  if (typeof backup.exportedAt !== "number") {
    throw new BackupFormatError("備份檔格式不正確：缺少 exportedAt");
  }
  for (const table of LEDGER_TABLES) {
    if (!Array.isArray(backup[table])) {
      throw new BackupFormatError(`備份檔格式不正確：${table} 不是陣列`);
    }
  }
}
