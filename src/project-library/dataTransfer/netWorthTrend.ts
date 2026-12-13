/**
 * 淨資產走勢（R08）的純函式：每個月「月底那一天」的淨資產。
 *
 * 規則跟帳戶頁的 A03 總覽同一套（netWorthSummary），只是把時間點換成月底：
 * - 餘額：初始餘額 + 月底（含）以前的交易（balance.ts 的 asOf）。月底之後的交易一律不計入該月，
 *   包含 X02 分期一次產生的未來期數、週期規則先產生的未來交易。
 * - 負債、封存帳戶、D04 餘額調整帳戶、X03 往來對象：照 netWorthSummary（負餘額算負債、封存照算、
 *   adjustment 不算、往來對象照算）。
 * - 外幣（T13）：用「該月底當時的匯率」換算 = valuationRates(asOf = 月底)：
 *   1. 帳戶估值匯率紀錄中日期 ≤ 月底的最近一筆，所以不同月份會套用不同匯率；
 *   2. 月底以前沒有紀錄 → 月底（含）以前最近一筆交易的匯率；
 *   3. 再沒有 → 缺匯率。
 *   R08 之前沒有日期的單一估值匯率（Account.exchangeRate）視為最早的一筆，每個月都會用到，跟以前一樣。
 *   月底在所有交易與匯率紀錄之後時，結果就跟 A03 總覽（最新一筆）一模一樣。
 *   沒有匯率的外幣不併入，回報在 missingCurrencies（只列月底餘額不為 0 的幣別）。
 * 金額都是主幣別整數最小單位。
 */
import type { Account, CurrencyCode, ISODate, Transaction } from "../interface/ledger";
import { accountBalances } from "./balance";
import { latestRates, valuationRates } from "./currency";
import { addMonths, monthOf, monthRange, type MonthKey } from "./dailyGroups";
import { netWorthSummary, type NetWorthSummary } from "./netWorth";

type TrendAccount = Pick<
  Account,
  | "id"
  | "type"
  | "currency"
  | "initialBalance"
  | "exchangeRates"
  | "exchangeRate"
  | "sortOrder"
  | "excludeFromNetWorth"
>;

export interface NetWorthTrendPoint {
  month: MonthKey;
  /** 該月最後一天（含）；計入的交易都在這天以前 */
  asOf: ISODate;
  /** 主幣別：資產、負債（正數）、淨資產，已含換算的外幣 */
  assets: number;
  liabilities: number;
  netWorth: number;
  /** 月底有餘額但缺匯率而沒併入的外幣，依代碼排序 */
  missingCurrencies: CurrencyCode[];
}

/** 某一天（含）結束時的淨資產總覽；跟 A03 同一個 netWorthSummary，只是只看那天以前的交易 */
export function netWorthAsOf(
  accounts: readonly TrendAccount[],
  transactions: readonly Transaction[],
  asOf: ISODate,
  primaryCurrency: CurrencyCode,
): NetWorthSummary {
  const upTo = transactions.filter((t) => t.date <= asOf);
  const balances = accountBalances(accounts, upTo);
  const rates = valuationRates(
    accounts,
    latestRates(upTo, accounts, primaryCurrency),
    primaryCurrency,
    asOf,
  );
  return netWorthSummary(accounts, balances, primaryCurrency, rates);
}

/** 每個月月底的淨資產，順序同 months */
export function netWorthTrend(
  accounts: readonly TrendAccount[],
  transactions: readonly Transaction[],
  months: readonly MonthKey[],
  primaryCurrency: CurrencyCode,
): NetWorthTrendPoint[] {
  return months.map((month) => {
    const asOf = monthRange(month).to;
    const { primary, foreign } = netWorthAsOf(accounts, transactions, asOf, primaryCurrency);
    return {
      month,
      asOf,
      assets: primary.assets,
      liabilities: primary.liabilities,
      netWorth: primary.netWorth,
      missingCurrencies: foreign
        .filter((f) => !f.converted && (f.assets !== 0 || f.liabilities !== 0))
        .map((f) => f.currency),
    };
  });
}

/**
 * 走勢要畫哪幾個月：以 endMonth 為終點往前最多 count 個月（由舊到新），
 * 但不早於第一筆交易的月份（再往前只會是一條初始餘額的水平線）。
 * 沒有交易、或第一筆交易在 endMonth 之後時只回 [endMonth]。
 */
export function trendMonths(
  endMonth: MonthKey,
  count: number,
  transactions: readonly Pick<Transaction, "date">[],
): MonthKey[] {
  let earliest: ISODate | undefined;
  for (const t of transactions) if (!earliest || t.date < earliest) earliest = t.date;
  const first = earliest ? monthOf(earliest) : endMonth;
  const months: MonthKey[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    const month = addMonths(endMonth, -i);
    if (i > 0 && month < first) break;
    months.push(month);
  }
  return months.reverse();
}
