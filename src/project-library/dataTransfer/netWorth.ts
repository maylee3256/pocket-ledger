/**
 * 淨資產總覽（A03）的純函式：把各帳戶餘額分成資產與負債，依幣別加總。
 *
 * 規則（帳戶頁總覽與之後的 R08 淨資產走勢共用）：
 * - 一律看「帳戶餘額的正負」，不看帳戶類型：餘額 > 0 計入資產，餘額 < 0 的絕對值計入負債。
 *   - 信用卡欠款（負餘額）→ 負債，這是完成條件「信用卡餘額算負債」。
 *   - 信用卡溢繳（正餘額）→ 資產：那是發卡行欠你的錢，下期會抵掉帳單；
 *     若改成「從負債扣掉」，在只有一張溢繳卡時負債會變成負數，畫面反而難懂。淨資產兩種做法相同。
 *   - 非信用卡帳戶透支（例如銀行負餘額）→ 同樣計入負債，因為那也是欠銀行的錢。
 * - 只算一般帳戶（accounts.ts 的 isRegularAccount），群組小計也一樣：
 *   - D04 餘額調整帳戶（type "adjustment"）不計入：它只是匯入時對沖「餘額調整」用的，餘額沒有實際意義。
 *   - X03 往來對象（type "debt"）不計入：應收應付只在 /debts 看未結金額，不算進資產、負債與淨資產。
 *     代墊時錢從一般帳戶轉走，淨資產會跟著減少，等對方還款轉回來才回升。
 * - 使用者設為「不納入淨資產」的帳戶（Account.excludeFromNetWorth）不計入總覽與走勢；
 *   群組小計仍計入，小計才會等於該組列出的餘額。
 * - 封存帳戶仍計入：封存只是不在記帳選單出現，裡面的錢或欠款還在；餘額為 0 時本來就沒有影響。
 * - 多幣別（T13）：外幣帳戶的餘額仍以自身幣別累計，總覽時才用「目前匯率」換算成主幣別併入。
 *   目前匯率由呼叫端給（currency.ts 的 valuationRates：帳戶估值匯率 → 最近一筆交易的匯率）；
 *   同幣別先加總資產、負債再各換算一次（只捨入一次）。沒有匯率的幣別不併入，另列「缺匯率」。
 *   不傳 rates 時跟 T13 之前一樣：外幣全部不換算、各自另列。
 * 金額都是整數最小單位（見 money.ts）。
 */
import type { Account, CurrencyCode, ID } from "../interface/ledger";
import { isRegularAccount } from "./accounts";
import { convertAmount } from "./currency";

/** 淨資產、小計要算的帳戶；type 可省略（只帶餘額欄位的呼叫端），省略視為一般帳戶 */
type ValuedAccount = Pick<Account, "id" | "currency" | "initialBalance"> &
  Partial<Pick<Account, "type" | "excludeFromNetWorth">>;

const counted = (account: ValuedAccount) =>
  account.type === undefined || isRegularAccount({ type: account.type });

export interface NetWorthTotals {
  currency: CurrencyCode;
  /** 正餘額加總 */
  assets: number;
  /** 負餘額的絕對值加總，以正數表示 */
  liabilities: number;
  /** 資產 − 負債 */
  netWorth: number;
}

/** 某個外幣的小計：數字是該幣別自身的金額；有匯率時另附換算成主幣別的結果 */
export interface ForeignNetWorthTotals extends NetWorthTotals {
  /** 用來換算的匯率（1 單位該幣別 = rate 主幣別）；沒有代表缺匯率、未併入 primary */
  rate?: string;
  /** 換算成主幣別的資產、負債、淨資產（已併入 primary）；沒有匯率時不存在 */
  converted?: Omit<NetWorthTotals, "currency">;
}

export interface NetWorthSummary {
  /**
   * 主幣別（appConfig.defaultCurrency）的總覽：主幣別帳戶 + 有匯率的外幣換算後的加總；
   * 沒有任何帳戶時三個數字都是 0
   */
  primary: NetWorthTotals;
  /** 其他幣別的小計，依幣別代碼排序；只列出有帳戶的幣別 */
  foreign: ForeignNetWorthTotals[];
}

function emptyTotals(currency: CurrencyCode): NetWorthTotals {
  return { currency, assets: 0, liabilities: 0, netWorth: 0 };
}

/**
 * @param balances accountBalances() 的結果；找不到的帳戶用 initialBalance（與帳戶頁列表一致）
 * @param rates 幣別 → 目前匯率（valuationRates 的結果）；省略則外幣都不換算
 */
export function netWorthSummary(
  accounts: readonly ValuedAccount[],
  balances: ReadonlyMap<ID, number>,
  primaryCurrency: CurrencyCode,
  rates: ReadonlyMap<CurrencyCode, string> = new Map(),
): NetWorthSummary {
  const byCurrency = new Map<CurrencyCode, NetWorthTotals>();
  byCurrency.set(primaryCurrency, emptyTotals(primaryCurrency));

  for (const account of accounts.filter(counted)) {
    if (account.excludeFromNetWorth) continue;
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
  const foreign: ForeignNetWorthTotals[] = [...byCurrency.values()]
    .filter((t) => t.currency !== primaryCurrency)
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((t) => {
      const rate = rates.get(t.currency);
      const assets = rate ? convertAmount(t.assets, t.currency, rate, primaryCurrency) : null;
      const liabilities = rate
        ? convertAmount(t.liabilities, t.currency, rate, primaryCurrency)
        : null;
      if (!rate || assets === null || liabilities === null) return { ...t };
      return { ...t, rate, converted: { assets, liabilities, netWorth: assets - liabilities } };
    });

  for (const f of foreign) {
    if (!f.converted) continue;
    primary.assets += f.converted.assets;
    primary.liabilities += f.converted.liabilities;
  }
  primary.netWorth = primary.assets - primary.liabilities;
  return { primary, foreign };
}

export interface CurrencyTotal {
  currency: CurrencyCode;
  /** 餘額加總，可為負（整數最小單位） */
  total: number;
}

export interface ForeignCurrencyTotal extends CurrencyTotal {
  /** 換算成主幣別的加總（已併入 primary）；缺匯率時不存在 */
  convertedTotal?: number;
}

export interface AccountsSubtotal {
  /**
   * 主幣別的加總（主幣別帳戶 + 有匯率的外幣換算）；這組沒有主幣別帳戶、也沒有可換算的外幣時為 null
   * （畫面就不顯示「0」）
   */
  primary: CurrencyTotal | null;
  /** primary 是否含換算來的外幣（畫面標「約」） */
  includesConverted: boolean;
  /** 其他幣別各自的加總（自身幣別），依幣別代碼排序 */
  foreign: ForeignCurrencyTotal[];
}

/**
 * 帳戶群組小計（A02）：把一組帳戶的餘額依幣別加總，有匯率的外幣再換算併入主幣別。
 * 跟 netWorthSummary 同一套前提（但不理會 excludeFromNetWorth）：
 * - 餘額照正負相加，信用卡欠款（負餘額）會讓小計變少，等於「資產 − 負債」，跟淨資產同義。
 * - 外幣同幣別先加總再換算一次；缺匯率的外幣只列自身幣別、不併入。
 * - 找不到餘額的帳戶用 initialBalance（與帳戶頁列表一致）。
 * 群組只是顯示方式，上方 A03 總覽仍用 netWorthSummary 計算，不受分組影響。
 */
export function accountsSubtotal(
  accounts: readonly ValuedAccount[],
  balances: ReadonlyMap<ID, number>,
  primaryCurrency: CurrencyCode,
  rates: ReadonlyMap<CurrencyCode, string> = new Map(),
): AccountsSubtotal {
  const byCurrency = new Map<CurrencyCode, CurrencyTotal>();
  for (const account of accounts.filter(counted)) {
    const balance = balances.get(account.id) ?? account.initialBalance;
    const totals = byCurrency.get(account.currency);
    if (totals) totals.total += balance;
    else byCurrency.set(account.currency, { currency: account.currency, total: balance });
  }
  const foreign: ForeignCurrencyTotal[] = [...byCurrency.values()]
    .filter((t) => t.currency !== primaryCurrency)
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((t) => {
      const rate = rates.get(t.currency);
      const converted = rate ? convertAmount(t.total, t.currency, rate, primaryCurrency) : null;
      return converted === null ? { ...t } : { ...t, convertedTotal: converted };
    });

  const own = byCurrency.get(primaryCurrency);
  const convertedSum = foreign.reduce((sum, f) => sum + (f.convertedTotal ?? 0), 0);
  const includesConverted = foreign.some((f) => f.convertedTotal !== undefined);
  const primary =
    own || includesConverted
      ? { currency: primaryCurrency, total: (own?.total ?? 0) + convertedSum }
      : null;
  return { primary, includesConverted, foreign };
}
