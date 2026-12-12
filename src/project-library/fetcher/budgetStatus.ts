import {
  evaluateBudgets,
  budgetProjectIdsWithoutPeriod,
  budgetQueryRange,
} from "../dataTransfer/budgets";
import type { BudgetStatus } from "../dataTransfer/budgets";
import type { MonthKey } from "../dataTransfer/dailyGroups";
import type { CurrencyCode, Transaction } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";

/**
 * X05：讀出某個月份全部預算的狀態（預算頁、首頁超支提示共用）。
 * 只讀需要的交易：每月／每年預算用 date 索引讀該期間，「整個專案」預算用 projectId 索引讀該專案；
 * 沒有預算時不讀交易。
 */
export async function loadBudgetStatuses(
  source: LedgerSource,
  month: MonthKey,
  primaryCurrency: CurrencyCode,
): Promise<BudgetStatus[]> {
  const budgets = await source.listBudgets();
  if (budgets.length === 0) return [];
  const range = budgetQueryRange(budgets, month);
  const [accounts, categories, ...lists] = await Promise.all([
    source.listAccounts(),
    source.listCategories(),
    range ? source.listTransactions(range) : Promise.resolve([]),
    ...budgetProjectIdsWithoutPeriod(budgets).map((projectId) =>
      source.listTransactions({ projectId }),
    ),
  ]);
  // 兩種查詢可能讀到同一筆（當月且屬於專案），依 id 去重，否則會算兩次
  const byId = new Map<string, Transaction>();
  for (const list of lists) for (const tx of list) byId.set(tx.id, tx);
  return evaluateBudgets(budgets, [...byId.values()], {
    month,
    accountsById: new Map(accounts.map((a) => [a.id, a])),
    categories,
    primaryCurrency,
  });
}
