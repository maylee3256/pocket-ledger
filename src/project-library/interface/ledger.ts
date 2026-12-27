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

/**
 * "debt"（X03 應收應付）：不是真的帳戶，而是一個往來對象（某人、某單位）在某幣別的未結金額。
 * 代墊、借入、還款都記成「一般帳戶 ⇄ 對象」的轉帳，所以不計入收支、兩邊餘額自動正確；
 * 對象的餘額就是未結金額：正數＝對方欠我（應收），負數＝我欠對方（應付）。
 * 對象不出現在帳戶頁列表與記帳選單（accounts.ts 的 isDebtAccount），只在 /debts 管理；
 * 也不計入淨資產與群組小計（dataTransfer/netWorth.ts）。規則見 dataTransfer/debts.ts。
 *
 * "adjustment"（D04 匯入的餘額調整）：每個幣別一個的隱藏帳戶，只當對沖用。原 App 的「餘額調整」
 * 記成「餘額調整帳戶 ⇄ 該帳戶」的轉帳，不計入收支、該帳戶餘額照樣對得上。它的餘額沒有實際意義，
 * 所以不出現在帳戶頁、記帳與批次改帳戶選單、往來對象頁，也不計入淨資產與群組小計
 * （accounts.ts 的 isAdjustmentAccount、isRegularAccount）。
 */
export type AccountType =
  "cash" | "bank" | "credit" | "e-wallet" | "investment" | "other" | "debt" | "adjustment";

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
   * 信用卡額度（帳戶幣別整數最小單位）。只有信用卡有；剩餘可用額度 = 額度 − 目前欠款
   * （dataTransfer/accounts.ts 的 availableCredit）。不查詢、不建索引，舊資料與舊備份沒有這欄仍合法。
   */
  creditLimit?: number;
  /**
   * A02 帳戶群組名稱（使用者自訂，例如日常、儲蓄、投資）；沒有值代表「未分組」。
   * 只存名稱、不另開群組表：群組沒有其他屬性，改名時逐一改帳戶即可；
   * 群組順序由組內帳戶的 sortOrder 決定（見 dataTransfer/accounts.ts 的 groupActiveAccounts）。
   * 不查詢、不建索引，所以沒有升 Dexie 版本，舊備份沒有這欄仍合法。
   */
  group?: string;
  /**
   * 估值匯率紀錄（T13、R08）：每筆是「某天記下的 1 單位本帳戶幣別 = 多少主幣別」，十進位字串，例如 "31.5"。
   * 只有外幣帳戶有意義，給淨資產、群組小計與淨資產走勢換算餘額用（dataTransfer/currency.ts 的 valuationRates）：
   * 某天用「日期 ≤ 該天的最近一筆」，A03 總覽用最新一筆；沒有就用該幣別最近一筆交易的匯率。
   * 不影響任何交易的換算（交易自己存 baseAmount）。存檔時依日期由舊到新排序、同一天只有一筆。
   * 不查詢、不建索引，所以沒有升 Dexie 版本；舊備份沒有這欄仍合法。
   */
  exchangeRates?: AccountRateRecord[];
  /**
   * R08 之前的單一估值匯率（沒有日期）。不做升級：讀取時當成一筆「未記日期」、比所有日期都早的紀錄
   * （currency.ts 的 accountRateRecords），所以舊資料每個月都照舊套用它，舊備份也能直接匯入。
   * 帳戶表單仍可修改或刪除它，也可替它補上日期（補了就搬進 exchangeRates）。新資料不再寫這欄。
   */
  exchangeRate?: string;
  /**
   * 使用者選擇不納入淨資產（A03 總覽與 R08 走勢）；沒有值代表納入。只影響淨資產，帳戶列表、群組小計、
   * 收支報表照舊。不查詢、不建索引，舊資料與舊備份沒有這欄仍合法，所以不升 Dexie 也不升備份格式。
   */
  excludeFromNetWorth?: boolean;
  /**
   * 信用卡自動扣繳：到繳款日自動記一筆「扣款帳戶 → 本卡」的繳款轉帳，金額是該期未繳
   * （規則見 dataTransfer/cardAutopay.ts）。只有信用卡、且設了結帳日與繳款日時有效。
   * 不查詢、不建索引，舊資料與舊備份沒有這欄仍合法，所以不升 Dexie 也不升備份格式。
   */
  autopay?: CardAutopay;
  archived: boolean;
  sortOrder: number;
}

/** 信用卡自動扣繳設定（見 Account.autopay） */
export interface CardAutopay {
  /** 扣款帳戶：同幣別、未封存的一般帳戶 */
  fromAccountId: ID;
  /** 開啟那天；繳款日早於這天的帳單不自動繳，避免一開啟就把舊帳單繳掉 */
  since: ISODate;
  /**
   * 最後一期已處理（已產生繳款，或結帳後無需繳款）的帳單月份 YYYY-MM。
   * 之後不再處理這一期以前的帳單，所以使用者刪掉自動產生的繳款也不會被補回來。
   */
  lastMonth?: string;
}

/** 帳戶估值匯率的一筆紀錄（見 Account.exchangeRates） */
export interface AccountRateRecord {
  date: ISODate;
  /** 1 單位帳戶幣別 = rate 主幣別，標準化後的十進位字串（currency.ts 的 normalizeRateInput） */
  rate: string;
}

export type CategoryKind = "expense" | "income";

export interface Category {
  id: ID;
  name: string;
  kind: CategoryKind;
  /** 兩層分類：有值代表子分類 */
  parentId?: ID;
  icon?: string;
  /** 使用者選的顏色（#rrggbb）；沒有值用預設色（dataTransfer/categoryColors.ts）。不建索引 */
  color?: string;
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
  /**
   * T13：外幣帳戶的收支在記帳當下的匯率，1 單位帳戶幣別 = 多少主幣別，十進位字串（使用者輸入的值，
   * 標準化後存），只給畫面顯示與「同幣別上一次的匯率」預設值用；加總一律讀 baseAmount。
   */
  rate?: string;
  /**
   * T13：換算成主幣別的金額（主幣別整數最小單位），存檔時由 amount × rate 四捨五入算出並固定下來，
   * 之後改帳戶估值匯率或記了別的匯率都不會變（不回溯）。主幣別帳戶的交易與轉帳不存。
   * T13 之前的外幣交易沒有這欄：報表排除並標示「缺匯率」（dataTransfer/currency.ts）。
   */
  baseAmount?: number;
  /**
   * T13：跨幣別轉帳的轉入金額（轉入帳戶幣別的整數最小單位）；amount 仍是轉出帳戶幣別。
   * 同幣別轉帳不存，轉入帳戶增加 amount（balance.ts）。
   */
  toAmount?: number;
  /**
   * T16 主幣別帳戶的外幣消費（例如台幣信用卡刷日幣）：原始幣別。只有主幣別帳戶的收支有，
   * 而且一定跟 originalAmount 一起出現。amount 仍是主幣別（使用者照帳單輸入，含 foreignFee），
   * 所以餘額、報表、預算都不受影響；這幾欄只給顯示、還原表單與匯出用（dataTransfer/foreignSpend.ts）。
   * 不查詢、不建索引，沒有升 Dexie 版本；舊資料與舊備份沒有這些欄位仍合法。
   */
  originalCurrency?: CurrencyCode;
  /** T16：原始消費金額（originalCurrency 的整數最小單位），不含手續費 */
  originalAmount?: number;
  /**
   * T16：海外手續費換成主幣別的整數金額，已經算在 amount 裡（amount ＝ 消費 ＋ foreignFee）。
   * 手續費不論用哪種幣別輸入都存這欄；沒有手續費就不存。
   */
  foreignFee?: number;
  /**
   * T16：手續費用原始幣別輸入時的金額（originalCurrency 的整數最小單位），只給還原表單與顯示用；
   * foreignFee 是它依消費的隱含匯率換算的結果（currency.ts 的 scaleByAmounts）。用主幣別輸入時不存。
   */
  originalFee?: number;
  /**
   * D04：CSV 匯入時由來源列內容算出的指紋（例如 "moze:1a2b3c#0"）。再匯入同一份或更新的匯出檔時，
   * 指紋已存在的列就略過，避免重複匯入（dataTransfer/mozeImport.ts）。手動記的交易沒有這欄。
   * 匯入後修改交易不會改指紋，所以改過的那筆也不會被重新匯入。不查詢、不建索引（匯入時整批比對）。
   */
  importKey?: string;
  /**
   * A05：帳戶對帳時勾選「已核對」。只有 true 才存（取消就刪掉欄位）；不查詢、不建索引，沒有升 Dexie 版本。
   * 轉帳只有這一個旗標，轉出、轉入兩邊的帳戶明細頁看到同一個狀態。
   */
  reconciled?: boolean;
  /**
   * 信用卡「延後入帳」：帳單期別改用這天歸屬（dataTransfer/creditCardStatement.ts 的 statementDateOf），
   * 交易日期 date 不變，所以帳戶餘額、報表、日曆都不受影響。只有延後才存（取消延後就刪掉欄位），
   * 早於或等於 date 時忽略（例如延後後又把交易日期改晚）。轉帳只有這一個欄位，只有信用卡帳單會讀它。
   * 不查詢、不建索引，沒有升 Dexie 版本；舊資料與舊備份沒有這欄仍合法。
   */
  postDate?: ISODate;
  /**
   * X02 分期：這筆是哪一組分期的第幾期。一組分期在建立時一次產生全部期數（dataTransfer/installments.ts），
   * 每期都是一般的收支，可個別修改或刪除；整組修改、刪除時依 groupId 找回同組的交易。
   * 不查詢、不建索引（分期頁把交易整批讀出來分組），所以沒有升 Dexie 版本。
   */
  installment?: TransactionInstallment;
  /**
   * T06 標籤（Tag.id），一筆可貼多個、不重複，順序是使用者點選的順序。沒有標籤就不存這欄（不存空陣列）。
   * Dexie v2 起有 multiEntry 索引（*tagIds），刪除標籤時用它找出要拿掉標籤的交易。
   */
  tagIds?: ID[];
  /**
   * T12 退款：這筆是哪一筆支出的退款（指向原支出的 id）。退款存成 type "income"，帳戶餘額照收入增加；
   * 報表、預算、專案把它當成「負的支出」，從原支出的分類與專案扣掉（currency.ts 的 incomeExpenseEffect）。
   * categoryId、projectId 存原支出當下的值（日期區間與專案索引查得到，不必再找原交易），
   * 原支出改分類或專案時由 saveTransactions 一併更新（dataTransfer/refunds.ts 的 syncRefunds）。
   * 規則見 dataTransfer/refunds.ts。不查詢、不建索引，所以沒有升 Dexie 版本。
   */
  refundOfId?: ID;
  /**
   * X07 銷帳差額：這筆收入或支出是哪一筆收款／還款（跟往來對象之間的轉帳）銷帳時的差額，指向那筆轉帳的 id。
   * 銷帳時轉帳金額＝當時的未結金額（對象歸零），實收（實付）與它的差額另記在同一個一般帳戶，
   * 例如公司多匯的加班費記收入、自己吸收的刷卡手續費記支出；兩筆加起來等於實收（實付）。
   * 用法比照 feeForTransferId：修改、刪除轉帳時一起處理（dataTransfer/debts.ts 的 debtEntryFromDraft）。
   * 不查詢、不建索引，所以沒有升 Dexie 版本。
   */
  settlementForTransferId?: ID;
  /**
   * X08 勾選銷帳：對象頁勾選後一起銷帳的那一組共用這個 id（跟往來對象之間的轉帳＋差額收支）。
   * 差額記在對象帳戶上（收入或支出），讓整組對未結金額的影響為 0；差額的 id 就是這個 id。
   * 同組有一筆被刪、或被改到影響未結金額時整組解除（dataTransfer/debts.ts 的 releaseDebtClearing）。
   * 不查詢、不建索引，所以沒有升 Dexie 版本。
   */
  debtClearingId?: ID;
  createdAt: number;
  updatedAt: number;
}

/** X02：分期資訊；index 從 1 起算，count 是這組的總期數 */
export interface TransactionInstallment {
  groupId: ID;
  index: number;
  count: number;
}

/**
 * T06 標籤：跨分類的自由標記（例如「報帳」「生日」）。只有名稱，沒有層級、不封存；
 * 刪除標籤會從所有交易、週期規則拿掉它（dataTransfer/tags.ts）。名稱不分大小寫不可重複。
 */
export interface Tag {
  id: ID;
  name: string;
  sortOrder: number;
}

/**
 * 「用初始值開新表單」（TransactionFormProvider 的 openNew）的初始值。
 * 不含日期與時間：帶入時一律用今天、現在（plan.md「範本不含日期，帶入時用今天」）。
 * 也不含匯率：外幣帳戶帶入時用「同幣別上一次的匯率」，避免範本裡的舊匯率被默默沿用。
 * 帳戶、分類、專案、標籤找不到或已封存時，帶入時改用預設值或略過（dataTransfer/transactionPrefill.ts）。
 */
export interface TransactionPrefill {
  type: TransactionType;
  /** 帳戶幣別的整數最小單位；沒有代表帶入後再輸入金額 */
  amount?: number;
  accountId?: ID;
  toAccountId?: ID;
  /** 跨幣別轉帳的轉入金額（轉入帳戶幣別） */
  toAmount?: number;
  categoryId?: ID;
  projectId?: ID;
  tagIds?: ID[];
  note?: string;
  /** 轉帳手續費（T03）；帶入後存檔時照樣另記一筆支出 */
  fee?: { amount: number; categoryId?: ID };
  /** T16 主幣別帳戶的外幣消費（欄位意義同 Transaction）；amount 是含手續費的主幣別總額 */
  originalCurrency?: CurrencyCode;
  originalAmount?: number;
  foreignFee?: number;
  originalFee?: number;
}

export interface Project {
  id: ID;
  name: string;
  startDate?: ISODate;
  endDate?: ISODate;
  archived: boolean;
}

/** 預算方案裡一個分類的每月上限（主幣別整數最小單位）；主分類含其子分類 */
export interface BudgetCategoryLimit {
  categoryId: ID;
  limit: number;
  /**
   * X06 結轉：從這個月份（YYYY-MM）開始，這個分類每月的剩餘或超支帶到下個月
   * （dataTransfer/budgets.ts 的 budgetCarryOver）。有值＝開啟結轉；沒有值＝不結轉。
   * 開啟時記下當月，避免把開啟之前好幾個月的剩餘一次帶進來。
   */
  rolloverSince?: string;
  /** 關閉這個分類的門檻提醒（不提示「接近上限」，超支仍會提示）；沒有＝照方案的 alertPercent 提示 */
  alertOff?: true;
}

/**
 * X05 預算方案：每月計算，填各主分類、子分類的上限；沒填的分類不納入管理。
 * 總額不另外存，是分類上限的加總（dataTransfer/budgets.ts 的 budgetTotalStatus）；
 * 舊資料可能還留著 totalLimit 欄位，讀取時忽略，重新儲存方案時拿掉。
 * 多個方案同時生效。只計支出，換算成主幣別比較。規則見 dataTransfer/budgets.ts。
 * Dexie v4／備份格式 v4 起是這個結構；之前的單一範圍預算在升級時清掉（使用者重新設定）。
 */
export interface Budget {
  id: ID;
  name: string;
  /** 各分類的上限；沒列的分類不納入管理。同一個分類只出現一次 */
  categoryLimits: BudgetCategoryLimit[];
  /** 用到幾 % 開始提示（1–100 的整數）；沒有用 80 */
  alertPercent?: number;
  /** 關閉總額（分類加總）的門檻提醒（不提示「接近上限」，超支仍會提示）；沒有＝照 alertPercent 提示 */
  totalAlertOff?: true;
}

export type RecurringFrequency = "daily" | "weekly" | "monthly" | "yearly";

/**
 * X01 週期交易規則。開啟 App 時把 nextDate ≤ 今天的每一期補產生成交易（dataTransfer/recurring.ts）。
 * 週期日期一律由 anchorDate 起算（第 k 期 = anchorDate + k × interval 個單位），不由上一期往後推：
 * 31 日的月規則遇到 2 月記在月底，3 月又回到 31 日，不會一路漂到 28 日。
 */
export interface RecurringRule {
  id: ID;
  frequency: RecurringFrequency;
  /** 每幾個單位一次（正整數），例如 frequency=weekly、interval=2 是每兩週 */
  interval: number;
  /** 下一次要產生的日期；補產生後在同一個資料庫交易內往後推 */
  nextDate: ISODate;
  /**
   * X01：週期的起算日（第一期）。可選：沒有時以 nextDate 當起算日，第一次補產生就會寫入。
   * 不查詢、不建索引，所以沒有升 Dexie 版本。
   */
  anchorDate?: ISODate;
  /** X01：最後一期不晚於這天（含）；沒有代表不結束。不建索引 */
  endDate?: ISODate;
  /**
   * 產生交易用的範本。外幣帳戶的收支存 rate，每期用這個匯率重算 baseAmount（不自動抓匯率）；
   * time 不使用（週期交易沒有時間）。
   */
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
  /** T06：formatVersion 2 起 */
  tags: Tag[];
  /** T09：formatVersion 2 起 */
}
