/**
 * 帳務資料模型（對應 docs/plan.md「資料模型」）。
 * 金額一律存「整數的最小單位」：TWD 存元、USD 存分，避免浮點誤差。
 */

export type ID = string;
/** ISO 日期 YYYY-MM-DD；不存時區，記帳以當地日期為準 */
export type ISODate = string;
/** 24 小時制時間 HH:mm（00:00–23:59）；跟 ISODate 一樣是當地時間，不存時區 */
export type TimeOfDay = string;
export type CurrencyCode = "TWD" | "USD" | "JPY" | (string & {});

export type AccountType = "cash" | "bank" | "credit" | "e-wallet" | "investment" | "other";

export interface Account {
  id: ID;
  name: string;
  type: AccountType;
  currency: CurrencyCode;
  /** 初始餘額；目前餘額由交易加總得出，不另外存 */
  initialBalance: number;
  /** 信用卡結帳日、繳款日（每月第幾天） */
  statementDay?: number;
  dueDay?: number;
  /**
   * A02 帳戶群組名稱（使用者自訂，例如日常、儲蓄、投資）；沒有值代表「未分組」。
   * 只存名稱、不另開群組表：群組沒有其他屬性，改名時逐一改帳戶即可；
   * 群組順序由組內帳戶的 sortOrder 決定（見 dataTransfer/accounts.ts 的 groupActiveAccounts）。
   * 不查詢、不建索引，所以沒有升 Dexie 版本，舊備份沒有這欄仍合法。
   */
  group?: string;
  archived: boolean;
  sortOrder: number;
}

export type CategoryKind = "expense" | "income";

export interface Category {
  id: ID;
  name: string;
  kind: CategoryKind;
  /** 兩層分類：有值代表子分類 */
  parentId?: ID;
  icon?: string;
  archived: boolean;
  sortOrder: number;
}

export type TransactionType = "expense" | "income" | "transfer";

export interface Transaction {
  id: ID;
  type: TransactionType;
  /** 正整數；方向由 type 決定 */
  amount: number;
  accountId: ID;
  /** 僅 transfer 使用；轉帳不計入收支 */
  toAccountId?: ID;
  categoryId?: ID;
  projectId?: ID;
  date: ISODate;
  /**
   * 交易發生的時間（T05）。可選：T05 之前的舊資料、使用者清空時間的交易都沒有這欄，
   * 同日排序規則見 dataTransfer/transactionQuery.ts。不需要索引，所以沒有升 Dexie 版本。
   */
  time?: TimeOfDay;
  note?: string;
  /**
   * T03：這筆支出是哪一筆轉帳的手續費（指向轉帳的 id）。只有轉帳表單產生的手續費支出有值，
   * 修改／刪除轉帳時用它找回手續費一起處理（dataTransfer/transactions.ts 的 findTransferFee）。
   * 手續費本身是一般的支出：計入支出、扣轉出帳戶餘額，不需要特別處理。
   */
  feeForTransferId?: ID;
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: ID;
  name: string;
  startDate?: ISODate;
  endDate?: ISODate;
  archived: boolean;
}

export interface Budget {
  id: ID;
  name: string;
  period: "monthly" | "yearly" | "custom";
  limit: number;
  categoryIds?: ID[];
  projectId?: ID;
}

export interface RecurringRule {
  id: ID;
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  nextDate: ISODate;
  template: Omit<Transaction, "id" | "date" | "createdAt" | "updatedAt">;
}

/** 備份檔格式；formatVersion 給之後的資料升級（migrate）使用 */
export interface LedgerBackup {
  formatVersion: number;
  exportedAt: number;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  projects: Project[];
  budgets: Budget[];
  recurring: RecurringRule[];
}
