import type { Transaction as DexieTransaction } from "dexie";

/**
 * IndexedDB schema 與兩種版本號集中在這裡：
 * - Dexie 版本（LEDGER_DB_SCHEMAS）：手機上資料庫的結構，App 更新後開啟時自動升級。
 * - 備份格式版本（LEDGER_BACKUP_FORMAT_VERSION）：匯出的 JSON 檔結構，還原時由
 *   dataTransfer/backupMigration.ts 從檔案的版本依序升到目前版本。
 * 兩者分開計數：只加索引不必動備份格式；只改備份檔外層結構也不必動 Dexie。
 *
 * ## 改資料模型的步驟（例如 T05 加 time、T13 多幣別）
 *
 * 1. interface/ledger.ts 改型別。新增欄位一律可選（`?`），舊資料讀出來沒有這欄也不會壞。
 * 2. 判斷 Dexie 要不要升版，要的話在 LEDGER_DB_SCHEMAS 尾端加一筆（舊版本一個字都不要改，
 *    使用者手機上的資料庫是照舊版本建的）：
 *    - 要加／刪索引（例如要用 time 排序查詢）→ 寫 stores，只列有變動的 table。
 *    - 要幫舊資料補值或搬欄位（例如舊交易補 currency）→ 寫 upgrade。
 *    - 只加一個不需要索引、可以是 undefined 的欄位 → 不必升 Dexie 版本。
 * 3. 判斷備份格式要不要升版：舊備份檔直接還原後，資料若「不合目前的規則」就要升
 *    （例如欄位改名、必填欄位、需要補預設值）。要的話：
 *    - LEDGER_BACKUP_FORMAT_VERSION 加 1。
 *    - 在 backupMigration.ts 的 LEDGER_BACKUP_MIGRATIONS 尾端加 { from: 舊版號, migrate }，純函式。
 *    - 用新版 App 匯出一份，存成 dataTransfer/fixtures/ledgerBackup.v<新版>.json，
 *      並加到 backupMigration.test.ts 的 FIXTURES；舊 fixture 不要改也不要刪。
 *    Dexie upgrade 跟備份 migrate 做的是同一件事（舊資料 → 新規則），兩邊邏輯要一致；
 *    可以把轉換單筆資料的純函式寫在 dataTransfer/，兩邊共用。
 * 4. 補測試：Dexie 升級照 ledgerSchema.test.ts 的寫法（用舊 schema 建庫寫資料，再用新 schema
 *    開啟），備份升級照 backupMigration.test.ts。
 */

export const LEDGER_DB_NAME = "pocket-ledger";

/*
 * 已加過、但沒有升版的可選欄位（依上面第 2、3 點判斷，留紀錄給之後的人）：
 * - Transaction.time（T05）：不查詢、不建索引；舊交易與舊備份沒有 time 仍合法（排序規則有處理）。
 * - Transaction.feeForTransferId（T03）：只在修改／刪除轉帳時掃描找手續費，不建索引；舊資料沒有手續費。
 * - Account.group（A02）：帳戶頁在記憶體裡分組，不建索引；舊帳戶與舊備份沒有 group 即「未分組」。
 * - Transaction.rate／baseAmount／toAmount、Account.exchangeRate（T13）：都不查詢、不建索引，不升 Dexie。
 *   備份格式也不升：舊備份沒有這些欄位仍合法——主幣別交易本來就不需要；T13 之前的外幣收支沒有
 *   baseAmount，報表排除並標示「缺匯率」，不猜匯率補值（補了反而是假資料）；T13 之前不允許跨幣別轉帳，
 *   所以不會有缺 toAmount 的跨幣別轉帳。
 * - Account.exchangeRates（R08，有日期的估值匯率紀錄）：不查詢、不建索引，不升 Dexie 也不升備份格式。
 *   舊資料與舊備份只有沒日期的 exchangeRate：不寫升級函式，讀取時當成最早的一筆（currency.ts 的
 *   accountRateRecords），換算結果跟以前一樣；若硬補日期反而會改變過去月份的走勢。
 * - Transaction.projectId、projects 表（X04）：v1 就已建好 projectId 索引與 projects 表，備份也一直包含 projects，
 *   所以加上專案的讀寫方法不必升 Dexie 版本或備份格式；舊交易沒有 projectId 就是「不屬於專案」。
 * - RecurringRule.anchorDate／endDate（X01）：recurring 表與 nextDate 索引 v1 就有，新欄位不查詢、不建索引。
 *   備份格式也不升：沒有 anchorDate 的規則以 nextDate 起算、第一次補產生時寫入；沒有 endDate 就是不結束。
 * （以下兩筆 Budget 的紀錄是 v4 預算方案之前的單一範圍預算；v4 起 Budget 改成方案結構，見 v4 的說明。）
 * - Budget.alertPercent（X05）與預算的讀寫方法：budgets 表 v1 就有、備份也一直包含 budgets；
 *   預算在記憶體裡計算，不建索引。舊資料沒有 alertPercent 就用 80%。
 * - AccountType 加 "debt"（X03 往來對象）：只是帳戶類型多一個值，借還款存成一般轉帳，不查詢、不建索引；
 *   舊資料與舊備份沒有這種帳戶仍合法，所以不升 Dexie 也不升備份格式。
 * - AccountType 加 "adjustment"（D04 匯入的餘額調整帳戶，每個幣別一個）：同 "debt"，只是帳戶類型多一個值，
 *   調整存成一般轉帳，不查詢、不建索引（帳戶頁、選單、淨資產都在記憶體裡依 type 排除）。舊資料與舊備份
 *   沒有這種帳戶仍合法——之前匯入的餘額調整是收支，不必改寫，所以不升 Dexie 也不升備份格式。
 * - Transaction.importKey（D04 匯入指紋）：匯入時把現有交易整批讀出比對，不建索引；手動記的交易與舊備份
 *   沒有這欄仍合法，不升 Dexie 也不升備份格式。
 * - Transaction.installment（X02 分期）：分期頁把交易整批讀出來依 groupId 分組，不建索引；每期都是完整的
 *   一般收支，舊交易與舊備份沒有這欄就是「不是分期」，不升 Dexie 也不升備份格式。
 * - Budget.rolloverSince（X06 結轉，v4 起改成各分類的 BudgetCategoryLimit.rolloverSince，總額不結轉）：預算在記憶體裡計算，不建索引；結轉額度每次從交易重算、不存累計值。
 *   舊預算與舊備份沒有這欄就是「不結轉」（需求就是舊預算預設不結轉），不必補值，不升 Dexie 也不升備份格式。
 * - Budget.totalAlertOff、BudgetCategoryLimit.alertOff（每一行各自關閉門檻提醒）：預算在記憶體裡計算，不建索引；
 *   舊預算與舊備份沒有這欄就是「照門檻提醒」（跟以前一樣），不必補值，不升 Dexie 也不升備份格式。
 * - Account.creditLimit（信用額度）、Transaction.postDate（信用卡延後入帳）：都在記憶體裡計算，不建索引；
 *   舊資料與舊備份沒有這欄就是「沒設額度」「照交易日期入帳」，不升 Dexie 也不升備份格式。
 * - Account.autopay（信用卡自動扣繳）：讀出全部帳戶篩選，不建索引；舊資料與舊備份沒有這欄就是「不自動扣繳」，
 *   不升 Dexie 也不升備份格式。
 */

/** 備份檔 LedgerBackup.formatVersion 的目前版本；跟 DB 版本分開，因為備份檔格式不一定隨索引變動 */
export const LEDGER_BACKUP_FORMAT_VERSION = 4;

export const LEDGER_TABLES = [
  "accounts",
  "categories",
  "transactions",
  "projects",
  "budgets",
  "recurring",
  "tags",
] as const;

export type LedgerTableName = (typeof LEDGER_TABLES)[number];

export interface LedgerDbSchema {
  /** 嚴格遞增的正整數；ledgerSchema.test.ts 會檢查 */
  version: number;
  /** Dexie stores 語法：第一個是主鍵，其餘是索引；null 代表刪除該 table */
  /** "templates" 是 v3 已刪除的記帳範本表，只出現在歷史版本 */
  stores: Partial<Record<LedgerTableName | "templates", string | null>>;
  /**
   * 從上一版升上來時執行一次（新安裝不會跑）。用 tx.table("名稱") 存取，
   * 不要用 LedgerDB 的 db.transactions 等屬性：升級時那些物件還沒準備好。
   * 例：
   *   upgrade: (tx) =>
   *     tx.table("transactions").toCollection().modify((t) => { t.currency ??= "TWD"; }),
   */
  upgrade?: (tx: DexieTransaction) => Promise<void> | void;
}

/** 只能在尾端加新版本；舊版本是使用者手機上既有資料庫的事實，不能改 */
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
  {
    // T06 標籤、T09 記帳範本：兩張新表，加上交易的 tagIds multiEntry 索引（刪除標籤時找出貼了它的交易）。
    // 舊交易沒有 tagIds 就是沒標籤，不必補值，所以沒有 upgrade。
    // 備份格式同時升到 v2（backupMigration.ts 的 v1 → v2 補上空的 tags、templates）。
    version: 2,
    stores: {
      transactions: "id, date, accountId, toAccountId, categoryId, projectId, *tagIds",
      tags: "id, sortOrder",
      templates: "id, sortOrder",
    },
  },
  {
    // 移除記帳範本功能：刪掉 templates 表與裡面的資料。備份格式同時升到 v3。
    version: 3,
    stores: { templates: null },
  },
  {
    // 預算改成「預算方案」（總額 + 各分類金額，見 interface/ledger.ts 的 Budget），舊的單一範圍預算
    // （總預算／分類／專案、每年、整個專案）沒辦法一對一轉成方案，依需求直接清掉讓使用者重新設定。
    // budgets 表與索引不變。備份格式同時升到 v4（backupMigration.ts 的 v3 → v4 也清空 budgets）。
    version: 4,
    stores: {},
    upgrade: (tx) => tx.table("budgets").clear(),
  },
];

export const LEDGER_DB_VERSION = LEDGER_DB_SCHEMAS[LEDGER_DB_SCHEMAS.length - 1].version;
