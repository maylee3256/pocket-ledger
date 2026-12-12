import type { Account, Category, ID, LedgerBackup, Transaction } from "../interface/ledger";

/**
 * 帳務資料來源介面。畫面與 store 只依賴這個介面，不直接碰 IndexedDB。
 * 正式用 Dexie 實作（dexieSource.ts），測試用記憶體版（memorySource.ts），
 * 兩者都要通過 ledgerSource.contract.ts；之後若要雲端同步，再實作同一介面即可。
 */
export interface LedgerSource {
  listAccounts(): Promise<Account[]>;
  saveAccount(account: Account): Promise<void>;

  listCategories(): Promise<Category[]>;
  saveCategory(category: Category): Promise<void>;
  /** 使用這個分類的交易筆數（categoryId 相符）；有交易的分類只能封存不能刪 */
  countCategoryTransactions(categoryId: ID): Promise<number>;
  /**
   * 刪除分類。有交易或底下還有子分類時丟 CategoryInUseError（dataTransfer/categories.ts），不刪任何資料。
   * 刪除不存在的 id 不報錯。
   */
  deleteCategory(id: ID): Promise<void>;
  /**
   * 分類合併（C02）：fromId 的交易全部改成 toId、子分類搬到 toId 底下、
   * 週期規則與預算引用 fromId 的改成 toId，最後封存 fromId。規則見 dataTransfer/categoryMerge.ts。
   * 全部在同一個交易內完成，任何一步失敗都不改任何資料；不合法時丟 CategoryRuleError。
   */
  mergeCategory(fromId: ID, toId: ID): Promise<CategoryMergeResult>;

  listTransactions(query?: TransactionQuery): Promise<Transaction[]>;
  saveTransaction(tx: Transaction): Promise<void>;
  /**
   * 一次寫入多筆交易、並刪除 deleteIds（T03：轉帳 + 手續費支出、清掉手續費時刪舊的那筆）。
   * 全部在同一個交易內完成：任何一筆不合法（LedgerIntegrityError）或寫入失敗，都不改任何資料。
   * 刪除不存在的 id 不報錯；同一個 id 同時在 txs 與 deleteIds 時以寫入為準。
   */
  saveTransactions(txs: readonly Transaction[], options?: SaveTransactionsOptions): Promise<void>;
  deleteTransaction(id: ID): Promise<void>;

  exportAll(): Promise<LedgerBackup>;
  /**
   * 還原會覆蓋現有資料。收 unknown 是因為備份檔可能是舊版格式（JSON.parse 的結果），
   * 實作要先經過 migrateBackup 升到目前版本，再驗證、寫入；格式不對丟 BackupFormatError。
   */
  importAll(backup: unknown): Promise<void>;
}

export interface SaveTransactionsOptions {
  deleteIds?: readonly ID[];
}

export interface TransactionQuery {
  from?: string;
  to?: string;
  accountId?: ID;
  keyword?: string;
}

export interface CategoryMergeResult {
  /** 改掛到目標分類的交易筆數 */
  movedTransactions: number;
  /** 搬到目標分類底下的子分類 id */
  movedChildIds: ID[];
}
