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

  listTransactions(query?: TransactionQuery): Promise<Transaction[]>;
  saveTransaction(tx: Transaction): Promise<void>;
  deleteTransaction(id: ID): Promise<void>;

  exportAll(): Promise<LedgerBackup>;
  /**
   * 還原會覆蓋現有資料。收 unknown 是因為備份檔可能是舊版格式（JSON.parse 的結果），
   * 實作要先經過 migrateBackup 升到目前版本，再驗證、寫入；格式不對丟 BackupFormatError。
   */
  importAll(backup: unknown): Promise<void>;
}

export interface TransactionQuery {
  from?: string;
  to?: string;
  accountId?: ID;
  keyword?: string;
}
