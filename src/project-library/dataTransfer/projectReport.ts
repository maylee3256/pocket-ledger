/**
 * 專案報表（R05）的純函式：單一專案依分類的支出。
 *
 * 跟專案頁總覽（projects.ts 的 summarizeProject）同一套規則，數字才會一致：
 * - 只看 projectId 相符的交易；不看專案起訖日期（期間外記的也算）。
 * - 轉帳不計入。
 * - 外幣換算主幣別（T13）：讀交易上的 baseAmount；缺匯率或帳戶找不到的不計入，另回報筆數。
 * 所以分類加總 = 專案總支出。
 * 分類的歸併（子分類併入主分類、未分類、封存分類照算）直接重用 R02 的 buildCategoryBreakdown。
 */
import type { Account, Category, CurrencyCode, ID, Transaction } from "../interface/ledger";
import { buildCategoryBreakdown, type CategoryBreakdown } from "./categoryReport";

/** 專案依分類的支出（R02 的分類規則，只取這個專案的交易） */
export function projectCategoryBreakdown(
  projectId: ID,
  transactions: readonly Transaction[],
  categories: readonly Category[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  primaryCurrency: CurrencyCode,
): CategoryBreakdown {
  return buildCategoryBreakdown(
    transactions.filter((t) => t.projectId === projectId),
    categories,
    accounts,
    "expense",
    primaryCurrency,
  );
}
