import type { Account, Category, ID, LedgerBackup, Transaction } from "../interface/ledger";

/**
 * 帳務資料來源介面。畫面與 store 只依賴這個介面，不直接碰 IndexedDB。
 * 1.3 會用 Dexie 實作（dexieSource.ts）；測試可用記憶體版實作；
 * 之後若要雲端同步，再實作同一介面即可。
 */
export interface LedgerSource {
  listAccounts(): Promise<Account[]>;
  saveAccount(account: Account): Promise<void>;

  listCategories(): Promise<Category[]>;
  saveCategory(category: Category): Promise<void>;

  listTransactions(query?: TransactionQuery): Promise<Transaction[]>;
  saveTransaction(tx: Transaction): Promise<void>;
  deleteTransaction(id: ID): Promise<void>;

  exportAll(): Promise<LedgerBackup>;
  /** 還原會覆蓋現有資料 */
  importAll(backup: LedgerBackup): Promise<void>;
}

export interface TransactionQuery {
  from?: string;
  to?: string;
  accountId?: ID;
  keyword?: string;
}
