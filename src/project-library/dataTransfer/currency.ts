/**
 * T13 多幣別與匯率的純函式：匯率字串、換算、主幣別加總、「目前匯率」。
 *
 * 規則（記帳表單、首頁、搜尋、帳戶頁與之後 R01 起的報表共用）：
 * - 主幣別固定是 appConfig.defaultCurrency（docs/plan.md「勾選造成的調整」），呼叫端傳進來。
 * - 匯率一律是「1 單位外幣 = 多少主幣別」，以使用者看得懂的單位表示（例如 USD 31.5、JPY 0.2134），
 *   存成十進位字串（Transaction.rate、Account.exchangeRates），計算時用 BigInt 分數，不經過浮點數。
 * - 外幣收支在存檔時就把換算結果存成 Transaction.baseAmount（主幣別整數最小單位），
 *   之後加總只讀 baseAmount，不再用匯率重算：改了帳戶的估值匯率或之後記了不同匯率的交易，
 *   舊交易的換算都不變（完成條件「匯率存在交易上不回溯變動」）。
 * - 捨入：換算結果四捨五入到主幣別最小單位，0.5 遠離 0（正數就是 roundHalfUp；負的餘額取絕對值捨入後再加負號，
 *   讓 +x 與 −x 換算後剛好相反）。只在最後捨入一次。
 * - 舊資料（T13 之前記的外幣交易）沒有 baseAmount：不猜匯率，加總時排除並回報筆數（missingRateCount），
 *   畫面標示「缺匯率未計入」；使用者打開該筆、填匯率存檔即可補上。
 * - 轉帳不計入收支，所以轉帳本身不存 baseAmount；跨幣別轉帳另存 toAmount（轉入帳戶幣別），
 *   兩邊餘額各自正確（見 balance.ts）。
 */
import type {
  Account,
  AccountRateRecord,
  CurrencyCode,
  ID,
  ISODate,
  Transaction,
} from "../interface/ledger";
import { roundHalfUp } from "./amountInput";
import { minorDigits } from "./money";
import { compareTransactionsDesc } from "./transactionQuery";
import type { IncomeExpenseSummary } from "./transactions";

/** 匯率最多幾位小數；JPY→TWD 約 0.2 左右，6 位足夠表達銀行牌告的精度 */
export const RATE_MAX_DECIMALS = 6;
/** 匯率整數部分最多幾位；避免 BigInt 乘出超過安全整數的結果 */
export const RATE_MAX_INTEGER_DIGITS = 9;

/** 匯率的分數形式 p/q（皆為正） */
export interface RateFraction {
  p: bigint;
  q: bigint;
}

/**
 * 使用者輸入的匯率 → 標準字串（去掉千分位、空白、多餘的前導與結尾 0）；不合法回 null。
 * 合法：正數、最多 RATE_MAX_DECIMALS 位小數、整數部分最多 RATE_MAX_INTEGER_DIGITS 位。
 * 例："31.50" → "31.5"、".2134" → "0.2134"、"0" → null、"1e3" → null。
 */
export function normalizeRateInput(input: string): string | null {
  let cleaned = input.replace(/[,\s]/g, "");
  if (cleaned.startsWith(".")) cleaned = `0${cleaned}`;
  if (cleaned.endsWith(".")) cleaned = cleaned.slice(0, -1);
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const [rawInt, rawFrac = ""] = cleaned.split(".");
  const frac = rawFrac.replace(/0+$/, "");
  const int = rawInt.replace(/^0+(?=\d)/, "");
  if (rawFrac.length > RATE_MAX_DECIMALS || int.length > RATE_MAX_INTEGER_DIGITS) return null;
  if (/^0*$/.test(int) && frac === "") return null;
  return frac === "" ? int : `${int}.${frac}`;
}

/** 匯率輸入不合法時給使用者看的訊息 */
export const RATE_INPUT_HINT = `匯率要大於 0，最多 ${RATE_MAX_DECIMALS} 位小數`;

/** 標準匯率字串 → 分數；不合法回 null */
export function parseRate(rate: string): RateFraction | null {
  const normalized = normalizeRateInput(rate);
  if (normalized === null) return null;
  const [int, frac = ""] = normalized.split(".");
  return { p: BigInt(int + frac), q: 10n ** BigInt(frac.length) };
}

/**
 * 整數金額（fromCurrency 最小單位）× 匯率 → 主幣別（toCurrency）最小單位。
 * 例：USD 1050（$10.50）× 31.5 → TWD 331（330.75 四捨五入）；JPY 1000 × 0.2134 → TWD 213。
 * 可處理負數（帳戶餘額）；捨入規則見檔頭。匯率不合法回 null。
 */
export function convertAmount(
  amount: number,
  fromCurrency: CurrencyCode,
  rate: string,
  toCurrency: CurrencyCode,
): number | null {
  const fraction = parseRate(rate);
  if (!fraction) return null;
  const negative = amount < 0;
  const abs = BigInt(Math.abs(amount));
  const p = abs * fraction.p * 10n ** BigInt(minorDigits(toCurrency));
  const q = fraction.q * 10n ** BigInt(minorDigits(fromCurrency));
  const rounded = Number(roundHalfUp(p, q));
  // 避免 -0
  return negative && rounded !== 0 ? -rounded : rounded;
}

/**
 * 兩個金額之間隱含的匯率字串：1 單位 fromCurrency = ? toCurrency，四捨五入到 RATE_MAX_DECIMALS 位。
 * 用在跨幣別轉帳（轉出與轉入金額都由使用者輸入）顯示「約 1 USD = 31.5 TWD」，
 * 以及把轉帳當作該幣別最近一次的匯率（記帳表單的預設值、淨資產估值）。
 * 任一金額 ≤ 0 回 null。
 */
export function impliedRate(
  fromAmount: number,
  fromCurrency: CurrencyCode,
  toAmount: number,
  toCurrency: CurrencyCode,
): string | null {
  if (fromAmount <= 0 || toAmount <= 0) return null;
  const scale = 10n ** BigInt(RATE_MAX_DECIMALS);
  const p = BigInt(toAmount) * 10n ** BigInt(minorDigits(fromCurrency)) * scale;
  const q = BigInt(fromAmount) * 10n ** BigInt(minorDigits(toCurrency));
  const scaled = roundHalfUp(p, q);
  if (scaled === 0n) return null;
  const int = scaled / scale;
  const frac = (scaled % scale).toString().padStart(RATE_MAX_DECIMALS, "0").replace(/0+$/, "");
  return frac === "" ? int.toString() : `${int}.${frac}`;
}

/**
 * T16：依兩個金額的比例換算，value × to ÷ from，四捨五入（0.5 進位）到整數。
 * 用在外幣手續費換成主幣別：原始手續費 × 主幣別消費 ÷ 原始消費，等於套用消費的隱含匯率，
 * 而且三個數都是整數最小單位、value 與 from 同幣別，所以不用管小數位數，也只捨入一次。
 * from ≤ 0 或 value、to 為負時回 null。
 */
export function scaleByAmounts(value: number, from: number, to: number): number | null {
  if (from <= 0 || value < 0 || to < 0) return null;
  return Number(roundHalfUp(BigInt(value) * BigInt(to), BigInt(from)));
}

/**
 * T16：主幣別帳戶外幣消費的隱含匯率（1 單位原始幣別 = ? 主幣別），只給畫面顯示：
 * 原始消費 originalAmount 對上主幣別消費（amount − foreignFee，不含手續費）。
 * 不是外幣消費或金額不合理時回 null。
 */
export function foreignSpendRate(
  tx: Pick<Transaction, "amount" | "originalCurrency" | "originalAmount" | "foreignFee">,
  primaryCurrency: CurrencyCode,
): string | null {
  if (!tx.originalCurrency || tx.originalAmount === undefined) return null;
  return impliedRate(
    tx.originalAmount,
    tx.originalCurrency,
    tx.amount - (tx.foreignFee ?? 0),
    primaryCurrency,
  );
}

/**
 * 收支交易換算成主幣別的金額；不能換算回 null。
 * - 轉出帳戶是主幣別：就是 amount。
 * - 外幣帳戶：用存在交易上的 baseAmount（不重算）；舊資料沒有 baseAmount → null（缺匯率）。
 * - 帳戶找不到（例如還原了不完整的資料）→ null，不猜幣別。
 * 轉帳不計入收支，呼叫端不該拿轉帳來問；為了安全一樣回 null。
 */
export function baseAmountOf(
  tx: Pick<Transaction, "type" | "amount" | "baseAmount">,
  account: Pick<Account, "currency"> | undefined,
  primaryCurrency: CurrencyCode,
): number | null {
  if (tx.type === "transfer" || !account) return null;
  if (account.currency === primaryCurrency) return tx.amount;
  return tx.baseAmount ?? null;
}

/**
 * T12：收支交易在報表上的作用。退款（type "income" 且有 refundOfId）是「負的支出」：
 * 不算收入，從支出扣掉，所以分類報表、月收支、趨勢、預算、專案看到的都是扣除退款後的淨支出。
 */
export function isRefund(tx: Pick<Transaction, "type" | "refundOfId">): boolean {
  return tx.type === "income" && !!tx.refundOfId;
}

/**
 * 收支交易換算主幣別後對收入或支出的影響（T12）：
 * - 一般收入 → { kind: "income", amount: +base }；支出 → { kind: "expense", amount: +base }。
 * - 退款 → { kind: "expense", amount: −base }（扣原支出那一類）。
 * - 轉帳 → undefined（不計入收支）；缺匯率或帳戶找不到 → null（同 baseAmountOf）。
 * 報表一律透過這裡加總，退款的規則才只有一份。
 */
export function incomeExpenseEffect(
  tx: Pick<Transaction, "type" | "amount" | "baseAmount" | "refundOfId">,
  account: Pick<Account, "currency"> | undefined,
  primaryCurrency: CurrencyCode,
): { kind: "income" | "expense"; amount: number } | null | undefined {
  if (tx.type === "transfer") return undefined;
  const base = baseAmountOf(tx, account, primaryCurrency);
  if (base === null) return null;
  if (isRefund(tx)) return { kind: "expense", amount: -base };
  return { kind: tx.type, amount: base };
}

export interface BaseIncomeExpense {
  /** 主幣別的收入、支出、結餘（轉帳不計入） */
  summary: IncomeExpenseSummary;
  /** 外幣收支但沒有 baseAmount（或帳戶找不到）而沒有計入的筆數；轉帳不算 */
  missingRateCount: number;
}

/**
 * 換算成主幣別後加總收支（L01 首頁、L02 搜尋、R01 起的報表）。T12 退款從支出扣掉（incomeExpenseEffect）。
 * 只讀交易上存的 baseAmount，所以結果不受「目前匯率」影響。
 */
export function sumIncomeExpenseInBase(
  transactions: readonly Transaction[],
  accountsById: ReadonlyMap<ID, Pick<Account, "currency">>,
  primaryCurrency: CurrencyCode,
): BaseIncomeExpense {
  let income = 0;
  let expense = 0;
  let missingRateCount = 0;
  for (const tx of transactions) {
    const effect = incomeExpenseEffect(tx, accountsById.get(tx.accountId), primaryCurrency);
    if (effect === undefined) continue;
    if (effect === null) {
      missingRateCount++;
      continue;
    }
    if (effect.kind === "income") income += effect.amount;
    else expense += effect.amount;
  }
  return { summary: { income, expense, net: income - expense }, missingRateCount };
}

export interface CurrencyRate {
  /** 標準匯率字串：1 單位該幣別 = rate 主幣別 */
  rate: string;
  /** 取自哪一筆交易（帳戶設定的估值匯率沒有這欄） */
  transactionId?: ID;
}

/**
 * 每個外幣「最近一次用過」的匯率，來源依時間由新到舊（compareTransactionsDesc，跟列表同一套排序）：
 * - 外幣帳戶的收支：交易上的 rate。
 * - 跨幣別轉帳且其中一邊是主幣別：由轉出、轉入金額算出隱含匯率（impliedRate）。
 * 兩個外幣之間互轉（例如 USD → JPY）沒有主幣別資訊，不採用。
 * 用途：記帳表單的預設匯率（記住同幣別上一次的值）、淨資產估值的備援（見 valuationRates）。
 */
export function latestRates(
  transactions: readonly Transaction[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  primaryCurrency: CurrencyCode,
): Map<CurrencyCode, CurrencyRate> {
  const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
  const rates = new Map<CurrencyCode, CurrencyRate>();
  const sorted = [...transactions].sort(compareTransactionsDesc);
  for (const tx of sorted) {
    const from = currencyOf.get(tx.accountId);
    if (!from) continue;
    if (tx.type !== "transfer") {
      if (from === primaryCurrency || rates.has(from) || !tx.rate) continue;
      const rate = normalizeRateInput(tx.rate);
      if (rate) rates.set(from, { rate, transactionId: tx.id });
      continue;
    }
    const to = tx.toAccountId ? currencyOf.get(tx.toAccountId) : undefined;
    if (!to || to === from || tx.toAmount === undefined) continue;
    if (to === primaryCurrency && !rates.has(from)) {
      const rate = impliedRate(tx.amount, from, tx.toAmount, to);
      if (rate) rates.set(from, { rate, transactionId: tx.id });
    } else if (from === primaryCurrency && !rates.has(to)) {
      const rate = impliedRate(tx.toAmount, to, tx.amount, from);
      if (rate) rates.set(to, { rate, transactionId: tx.id });
    }
  }
  return rates;
}

/** 帳戶估值匯率紀錄；date 為空字串代表 R08 之前的單一匯率（Account.exchangeRate，沒有日期） */
export interface DatedRate {
  date: ISODate | "";
  /** 標準匯率字串 */
  rate: string;
}

type RateAccount = Pick<Account, "currency" | "exchangeRates" | "exchangeRate" | "sortOrder">;

/**
 * 帳戶的估值匯率紀錄，依日期由舊到新；格式不合的略過（資料入口已擋，這裡只是保險）。
 * 舊資料只有 exchangeRate 時當成一筆 date = "" 的紀錄：比所有日期都早，所以任何一天都會用到它，
 * 跟 R08 之前「每個月都套用」的行為一樣，不必寫升級函式、舊備份也能直接匯入。
 */
export function accountRateRecords(
  account: Pick<Account, "exchangeRates" | "exchangeRate">,
): DatedRate[] {
  const records: DatedRate[] = [];
  const legacy = account.exchangeRate ? normalizeRateInput(account.exchangeRate) : null;
  if (legacy) records.push({ date: "", rate: legacy });
  for (const r of account.exchangeRates ?? []) {
    const rate = typeof r?.rate === "string" ? normalizeRateInput(r.rate) : null;
    if (rate && typeof r.date === "string") records.push({ date: r.date, rate });
  }
  // 穩定排序：同一天（理論上不會有）保留原順序
  return records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 某天適用的帳戶估值匯率：日期 ≤ asOf 的最近一筆；asOf 省略（A03 總覽「今天」）用最新一筆。
 * 都沒有回 undefined，呼叫端改用交易匯率。
 */
export function accountRateOn(
  account: Pick<Account, "exchangeRates" | "exchangeRate">,
  asOf?: ISODate,
): DatedRate | undefined {
  const records = accountRateRecords(account);
  if (asOf === undefined) return records.at(-1);
  let found: DatedRate | undefined;
  for (const r of records) {
    if (r.date > asOf) break;
    found = r;
  }
  return found;
}

/**
 * 帳戶表單存檔時記下估值匯率（表單只有一個匯率欄，不列歷史）：
 * - 跟最新一筆相同 → 不變（只是打開表單再存，不會多一筆）。
 * - 不同且最新一筆就是 today → 覆蓋那一筆（同一天改來改去只留最後的值）。
 * - 不同且最新一筆是更早的日期（或是沒有日期的舊匯率）→ 新增一筆 today；舊紀錄保留，
 *   淨資產走勢的過去月份才會繼續用當時的匯率。
 * rate 必須已標準化。回傳新的 exchangeRates／exchangeRate（不改動輸入）。
 */
export function recordAccountRate(
  account: Pick<Account, "exchangeRates" | "exchangeRate">,
  rate: string,
  today: ISODate,
): Pick<Account, "exchangeRates" | "exchangeRate"> {
  const latest = accountRateOn(account);
  const records: AccountRateRecord[] = accountRateRecords(account)
    .filter((r): r is AccountRateRecord => r.date !== "")
    .map((r) => ({ ...r }));
  const result: Pick<Account, "exchangeRates" | "exchangeRate"> = {};
  if (account.exchangeRate) result.exchangeRate = account.exchangeRate;
  if (latest?.rate !== rate) {
    const last = records.at(-1);
    if (last && last.date === today) last.rate = rate;
    else records.push({ date: today, rate });
  }
  if (records.length > 0) result.exchangeRates = records;
  return result;
}

/**
 * 每個外幣在 asOf 那天的「帳戶估值匯率」：同幣別多個帳戶都有紀錄時取日期最近的那筆，
 * 同一天再取排序最前（sortOrder 最小）的帳戶——同一個幣別只用一個匯率，總覽才前後一致。
 */
function manualRatesOn(
  accounts: readonly RateAccount[],
  primaryCurrency: CurrencyCode,
  asOf?: ISODate,
): Map<CurrencyCode, DatedRate> {
  const rates = new Map<CurrencyCode, DatedRate>();
  const ordered = [...accounts].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const account of ordered) {
    if (account.currency === primaryCurrency) continue;
    const record = accountRateOn(account, asOf);
    const current = rates.get(account.currency);
    if (record && (!current || record.date > current.date)) rates.set(account.currency, record);
  }
  return rates;
}

/**
 * 淨資產、群組小計與淨資產走勢用的匯率（不做自動匯率，全部來自使用者輸入）：
 * 1. 帳戶上的估值匯率紀錄：日期 ≤ asOf 的最近一筆（asOf 省略 = A03 總覽，用最新一筆）。
 *    同幣別多個帳戶見 manualRatesOn。
 * 2. 沒有就用 latest（呼叫端給的「asOf 以前最近一次用過的匯率」，見 latestRates）。
 * 3. 都沒有 → 不在結果裡，畫面列為「缺匯率、未換算」。
 * 帳戶紀錄優先：那是使用者明確指定的估值；交易匯率可能是很久以前記的。
 */
export function valuationRates(
  accounts: readonly RateAccount[],
  latest: ReadonlyMap<CurrencyCode, CurrencyRate>,
  primaryCurrency: CurrencyCode,
  asOf?: ISODate,
): Map<CurrencyCode, string> {
  const rates = new Map<CurrencyCode, string>();
  for (const [currency, { rate }] of manualRatesOn(accounts, primaryCurrency, asOf)) {
    rates.set(currency, rate);
  }
  for (const [currency, { rate }] of latest) {
    if (currency !== primaryCurrency && !rates.has(currency)) rates.set(currency, rate);
  }
  return rates;
}

/**
 * 記帳表單的預設匯率：同幣別最近一筆交易用過的值優先（使用者最近實際換匯的價格），
 * 沒有才用帳戶上最新一筆估值匯率；都沒有回空字串，表單要求使用者輸入。
 */
export function defaultRateFor(
  currency: CurrencyCode,
  latest: ReadonlyMap<CurrencyCode, CurrencyRate>,
  accounts: readonly RateAccount[],
): string {
  const fromTx = latest.get(currency)?.rate;
  if (fromTx) return fromTx;
  const sameCurrency = accounts.filter((a) => a.currency === currency);
  // primaryCurrency 傳空字串：這裡只看同幣別帳戶，不需要排除主幣別
  return manualRatesOn(sameCurrency, "").get(currency)?.rate ?? "";
}
