/**
 * 淨資產總覽（A03）的純函式：把各帳戶餘額分成資產與負債，依幣別加總。
 *
 * 規則（帳戶頁總覽與之後的 R08 淨資產走勢共用）：
 * - 一律看「帳戶餘額的正負」，不看帳戶類型：餘額 > 0 計入資產，餘額 < 0 的絕對值計入負債。
 *   - 信用卡欠款（負餘額）→ 負債，這是完成條件「信用卡餘額算負債」。
 *   - 信用卡溢繳（正餘額）→ 資產：那是發卡行欠你的錢，下期會抵掉帳單；
 *     若改成「從負債扣掉」，在只有一張溢繳卡時負債會變成負數，畫面反而難懂。淨資產兩種做法相同。
 *   - 非信用卡帳戶透支（例如銀行負餘額）→ 同樣計入負債，因為那也是欠銀行的錢。
 * - 封存帳戶仍計入：封存只是不在記帳選單出現，裡面的錢或欠款還在；餘額為 0 時本來就沒有影響。
 * - 多幣別在 T13（匯率）之前不換算：主幣別單獨成一份總覽，其他幣別各自一份小計，不混在一起加。
 * 金額都是整數最小單位（見 money.ts）。
 */
import type { Account, CurrencyCode, ID } from "../interface/ledger";

export interface NetWorthTotals {
  currency: CurrencyCode;
  /** 正餘額加總 */
  assets: number;
  /** 負餘額的絕對值加總，以正數表示 */
  liabilities: number;
  /** 資產 − 負債 */
  netWorth: number;
}

export interface NetWorthSummary {
  /** 主幣別（appConfig.defaultCurrency）的總覽；沒有主幣別帳戶時三個數字都是 0 */
  primary: NetWorthTotals;
  /** 其他幣別的小計，依幣別代碼排序；只列出有帳戶的幣別 */
  foreign: NetWorthTotals[];
}

function emptyTotals(currency: CurrencyCode): NetWorthTotals {
  return { currency, assets: 0, liabilities: 0, netWorth: 0 };
}

/**
 * @param balances accountBalances() 的結果；找不到的帳戶用 initialBalance（與帳戶頁列表一致）
 */
export function netWorthSummary(
  accounts: readonly Pick<Account, "id" | "currency" | "initialBalance">[],
  balances: ReadonlyMap<ID, number>,
  primaryCurrency: CurrencyCode,
): NetWorthSummary {
  const byCurrency = new Map<CurrencyCode, NetWorthTotals>();
  byCurrency.set(primaryCurrency, emptyTotals(primaryCurrency));

  for (const account of accounts) {
    const balance = balances.get(account.id) ?? account.initialBalance;
    let totals = byCurrency.get(account.currency);
    if (!totals) {
      totals = emptyTotals(account.currency);
      byCurrency.set(account.currency, totals);
    }
    if (balance > 0) totals.assets += balance;
    else if (balance < 0) totals.liabilities -= balance;
  }

  for (const totals of byCurrency.values()) {
    totals.netWorth = totals.assets - totals.liabilities;
  }

  const primary = byCurrency.get(primaryCurrency)!;
  const foreign = [...byCurrency.values()]
    .filter((t) => t.currency !== primaryCurrency)
    .sort((a, b) => a.currency.localeCompare(b.currency));
  return { primary, foreign };
}

export interface CurrencyTotal {
  currency: CurrencyCode;
  /** 餘額加總，可為負（整數最小單位） */
  total: number;
}

export interface AccountsSubtotal {
  /** 主幣別的加總；這組沒有主幣別帳戶時為 null（畫面就不顯示「0」） */
  primary: CurrencyTotal | null;
  /** 其他幣別各自的加總，依幣別代碼排序；不換算、不併入 primary */
  foreign: CurrencyTotal[];
}

/**
 * 帳戶群組小計（A02）：把一組帳戶的餘額依幣別直接加總。
 * 跟 netWorthSummary 同一套前提：
 * - 餘額照正負相加，信用卡欠款（負餘額）會讓小計變少，等於「資產 − 負債」，跟淨資產同義。
 * - 外幣在 T13 之前不換算，各幣別另列。
 * - 找不到餘額的帳戶用 initialBalance（與帳戶頁列表一致）。
 * 群組只是顯示方式，上方 A03 總覽仍用 netWorthSummary 算全部帳戶，不受分組影響。
 */
export function accountsSubtotal(
  accounts: readonly Pick<Account, "id" | "currency" | "initialBalance">[],
  balances: ReadonlyMap<ID, number>,
  primaryCurrency: CurrencyCode,
): AccountsSubtotal {
  const byCurrency = new Map<CurrencyCode, CurrencyTotal>();
  for (const account of accounts) {
    const balance = balances.get(account.id) ?? account.initialBalance;
    const totals = byCurrency.get(account.currency);
    if (totals) totals.total += balance;
    else byCurrency.set(account.currency, { currency: account.currency, total: balance });
  }
  const foreign = [...byCurrency.values()]
    .filter((t) => t.currency !== primaryCurrency)
    .sort((a, b) => a.currency.localeCompare(b.currency));
  return { primary: byCurrency.get(primaryCurrency) ?? null, foreign };
}
