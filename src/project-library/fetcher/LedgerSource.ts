import type { RecurringRunResult } from "../dataTransfer/recurring";
import type {
  Account,
  Budget,
  Category,
  CurrencyCode,
  ID,
  ISODate,
  LedgerBackup,
  Project,
  RecurringRule,
  Tag,
  Transaction,
  TransactionType,
} from "../interface/ledger";

/**
 * 帳務資料來源介面。畫面與 store 只依賴這個介面，不直接碰 IndexedDB。
 * 正式用 Dexie 實作（dexieSource.ts），測試用記憶體版（memorySource.ts），
 * 兩者都要通過 ledgerSource.contract.ts；之後若要雲端同步，再實作同一介面即可。
 */
export interface LedgerSource {
  listAccounts(): Promise<Account[]>;
  saveAccount(account: Account): Promise<void>;

  listCategories(): Promise<Category[]>;
  /**
   * 新增或更新（同 id 覆蓋）。存的是子分類，而它的主分類自己還有交易或週期規則時
   * （主分類第一次有子分類），同一個交易內把那些紀錄搬到「〇〇（其他）」子分類
   * （dataTransfer/categories.ts 的容器規則）。名稱等規則由呼叫端先用 validateCategory 檢查。
   */
  saveCategory(category: Category): Promise<void>;
  /** 使用這個分類的交易筆數（categoryId 相符）；有交易的分類只能封存不能刪 */
  countCategoryTransactions(categoryId: ID): Promise<number>;
  /**
   * 刪除分類。有交易、底下還有子分類，或被週期規則（X01）、預算（X05）引用時
   * 丟 CategoryInUseError（dataTransfer/categories.ts），不刪任何資料。
   * 刪除不存在的 id 不報錯。
   */
  deleteCategory(id: ID): Promise<void>;
  /**
   * 分類合併（C02）：fromId 的交易全部改成 toId、子分類搬到 toId 底下、
   * 週期規則與預算引用 fromId 的改成 toId，最後封存 fromId。規則見 dataTransfer/categoryMerge.ts。
   * 全部在同一個交易內完成，任何一步失敗都不改任何資料；不合法時丟 CategoryRuleError。
   * A 帶著子分類合到沒有子分類的 B 時，B 原有（與 A 帶來）的交易與週期規則搬到「B（其他）」。
   */
  mergeCategory(fromId: ID, toId: ID): Promise<CategoryMergeResult>;

  /** X04 專案；依 compareProjects 排序（未封存在前、開始日期新的在前），含封存的 */
  listProjects(): Promise<Project[]>;
  /** 新增或更新（同 id 覆蓋）。名稱、日期的規則由呼叫端先用 validateProject 檢查 */
  saveProject(project: Project): Promise<void>;
  /** 使用這個專案的交易筆數（projectId 相符）；有交易的專案只能封存不能刪 */
  countProjectTransactions(projectId: ID): Promise<number>;
  /**
   * 刪除專案。有交易，或被週期規則、預算引用時丟 ProjectInUseError（dataTransfer/projects.ts），不刪任何資料；
   * 不會去改交易的 projectId。刪除不存在的 id 不報錯。
   */
  deleteProject(id: ID): Promise<void>;

  /** T06 標籤；依 sortOrder 排序 */
  listTags(): Promise<Tag[]>;
  /**
   * 新增或更新（同 id 覆蓋）。名稱空白丟 LedgerIntegrityError；
   * 重複名稱的規則由呼叫端先用 tags.ts 的 validateTagName 檢查。
   */
  saveTag(tag: Tag): Promise<void>;
  /**
   * 刪除標籤，並從所有交易、週期規則範本拿掉它（交易本身不刪、updatedAt 不變：
   * 拿掉標籤不是使用者改了那筆交易）。全部在同一個交易內完成。回傳被拿掉標籤的交易筆數；
   * 刪除不存在的 id 不報錯、回 0。
   */
  deleteTag(id: ID): Promise<number>;

  listTransactions(query?: TransactionQuery): Promise<Transaction[]>;
  saveTransaction(tx: Transaction): Promise<void>;
  /**
   * 一次寫入多筆交易、並刪除 deleteIds（T03：轉帳 + 手續費支出、清掉手續費時刪舊的那筆）。
   * 全部在同一個交易內完成：任何一筆不合法（LedgerIntegrityError）或寫入失敗，都不改任何資料。
   * 刪除不存在的 id 不報錯；同一個 id 同時在 txs 與 deleteIds 時以寫入為準。
   * T12：txs 裡的支出改了分類或專案時，它的退款（refundOfId）在同一次寫入改成一樣的值
   * （dataTransfer/refunds.ts 的 syncRefunds）；txs 裡明確給的退款以呼叫端為準。
   */
  saveTransactions(txs: readonly Transaction[], options?: SaveTransactionsOptions): Promise<void>;
  deleteTransaction(id: ID): Promise<void>;

  /** X01 週期規則；依 compareRecurringRules 排序（進行中依下一次日期，已結束的在後） */
  listRecurringRules(): Promise<RecurringRule[]>;
  /** 新增或更新（同 id 覆蓋）；不合法丟 RecurringRuleError（dataTransfer/recurring.ts 的 validateRecurringRule） */
  saveRecurringRule(rule: RecurringRule): Promise<void>;
  /** 刪除規則；已產生的交易保留（它們就是一般交易）。刪除不存在的 id 不報錯 */
  deleteRecurringRule(id: ID): Promise<void>;
  /**
   * 補產生到期的週期交易（nextDate ≤ today 的規則），規則見 dataTransfer/recurring.ts。
   * 讀規則、寫交易、推進 nextDate 都在同一個讀寫交易內：任何一步失敗都不改任何資料。
   * 已存在的交易 id 略過不覆蓋，所以重跑、同時跑兩次都不會重複產生。
   */
  runRecurringRules(options: RunRecurringOptions): Promise<RecurringRunResult>;
  /**
   * 信用卡自動扣繳：替設了 Account.autopay 的卡產生最近一期到期的繳款轉帳，規則見 dataTransfer/cardAutopay.ts。
   * 讀帳戶與交易、寫繳款、推進 autopay.lastMonth 都在同一個讀寫交易內；已存在的 id 略過不覆蓋，重跑不重複。
   */
  runCardAutopay(options: RunCardAutopayOptions): Promise<CardAutopayRunResult>;

  /** X05 預算方案；依 compareBudgets 排序（名稱） */
  listBudgets(): Promise<Budget[]>;
  /** 新增或更新（同 id 覆蓋）；不合法丟 BudgetRuleError（dataTransfer/budgets.ts 的 validateBudget） */
  saveBudget(budget: Budget): Promise<void>;
  /** 刪除預算；不影響任何交易。刪除不存在的 id 不報錯 */
  deleteBudget(id: ID): Promise<void>;

  /**
   * D04 匯入：一次新增帳戶、分類、專案與交易（同 id 覆蓋），全部在同一個交易內完成；
   * 任何一筆不合法（LedgerIntegrityError）或寫入失敗，都不改任何資料。跟 importAll 不同，不會清掉現有資料。
   * 匯入的子分類掛在既有主分類下、而那個主分類自己有紀錄時，比照 saveCategory 搬到「〇〇（其他）」。
   */
  importRecords(records: LedgerImportRecords): Promise<void>;

  exportAll(): Promise<LedgerBackup>;
  /**
   * 還原會覆蓋現有資料。收 unknown 是因為備份檔可能是舊版格式（JSON.parse 的結果），
   * 實作要先經過 migrateBackup 升到目前版本，再驗證、寫入；格式不對丟 BackupFormatError。
   */
  importAll(backup: unknown): Promise<void>;
}

export interface RunRecurringOptions {
  /** 補產生到這天（含），當地日期 */
  today: ISODate;
  /** 外幣範本換算 baseAmount 用的主幣別（appConfig.defaultCurrency） */
  primaryCurrency: CurrencyCode;
  /** 產生的交易的 createdAt；省略用 Date.now() */
  now?: number;
}

export interface RunCardAutopayOptions {
  /** 當地日期；繳款日 ≤ today 的帳單才處理 */
  today: ISODate;
  /** 產生的繳款的 createdAt；省略用 Date.now() */
  now?: number;
}

export interface CardAutopayRunResult {
  /** 新增的繳款筆數 */
  created: number;
  /** 新增了繳款的信用卡 id */
  accountIds: ID[];
}

export interface LedgerImportRecords {
  accounts: readonly Account[];
  categories: readonly Category[];
  projects: readonly Project[];
  transactions: readonly Transaction[];
  /** T06：原檔有標籤欄時新建的標籤；可省略 */
  tags?: readonly Tag[];
}

export interface SaveTransactionsOptions {
  deleteIds?: readonly ID[];
}

/**
 * 交易查詢條件，規則實作在 dataTransfer/transactionQuery.ts（兩種資料來源共用）。
 * 每個欄位都可省略；給了的條件之間是「且」，陣列內的多個值是「或」，空陣列等同不限。
 */
export interface TransactionQuery {
  /** 含頭含尾 */
  from?: ISODate;
  to?: ISODate;
  /** 單一帳戶（L01 起）；轉出或轉入帳戶相符都算。跟 accountIds 同時給時兩者都要符合 */
  accountId?: ID;
  /** L02 多選帳戶：符合任一即可，規則同 accountId（轉入帳戶也算） */
  accountIds?: readonly ID[];
  /**
   * L02 多選分類：符合任一即可。選主分類時含其子分類（資料來源依分類資料展開）。
   * 轉帳沒有分類，有這個條件時不會出現。
   */
  categoryIds?: readonly ID[];
  /** X04 專案：只回傳 projectId 相符的交易（轉帳有標專案也算）。Dexie 版會用 projectId 索引 */
  projectId?: ID;
  /** T06 標籤多選：貼了任一個就符合；沒有標籤的交易不會出現 */
  tagIds?: readonly ID[];
  /** L02 交易類型（支出／收入／轉帳），符合任一即可 */
  types?: readonly TransactionType[];
  /**
   * 關鍵字，不分大小寫、前後空白忽略。比對備註；L02 起也比對分類名稱（含主分類）
   * 與帳戶名稱（含轉入帳戶）。
   */
  keyword?: string;
}

export interface CategoryMergeResult {
  /** 改掛到目標分類的交易筆數 */
  movedTransactions: number;
  /** 搬到目標分類底下的子分類 id */
  movedChildIds: ID[];
}
