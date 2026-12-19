import { budgetQueryRange, evaluateBudgets } from "../dataTransfer/budgets";
import type { BudgetStatus } from "../dataTransfer/budgets";
import { buildCategoryTree } from "../dataTransfer/categories";
import type { MonthKey } from "../dataTransfer/dailyGroups";
import type { Category, CurrencyCode } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";

/** 分類依支出分類樹排序（主分類後接它的子分類），預算方案的分類行照這個順序；其他分類接在後面 */
export function categoriesInTreeOrder(categories: readonly Category[]): Category[] {
  const ordered = buildCategoryTree(categories, "expense").flatMap((n) => [
    n.category,
    ...n.children,
  ]);
  const seen = new Set(ordered.map((c) => c.id));
  return [...ordered, ...categories.filter((c) => !seen.has(c.id))];
}

/**
 * X05：讀出某個月份全部預算方案的狀態（預算頁、首頁超支提示共用）。
 * 只用 date 索引讀本月（有結轉時從最早的結轉起始月）的交易；沒有方案時不讀交易。
 */
export async function loadBudgetStatuses(
  source: LedgerSource,
  month: MonthKey,
  primaryCurrency: CurrencyCode,
): Promise<BudgetStatus[]> {
  const budgets = await source.listBudgets();
  const range = budgetQueryRange(budgets, month);
  if (!range) return [];
  const [accounts, categories, transactions] = await Promise.all([
    source.listAccounts(),
    source.listCategories(),
    source.listTransactions(range),
  ]);
  return evaluateBudgets(budgets, transactions, {
    month,
    accountsById: new Map(accounts.map((a) => [a.id, a])),
    categories: categoriesInTreeOrder(categories),
    primaryCurrency,
  });
}
