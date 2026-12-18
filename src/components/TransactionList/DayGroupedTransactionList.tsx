"use client";

import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { appConfig } from "@/project-library/config/appConfig";
import { sumIncomeExpenseInBase } from "@/project-library/dataTransfer/currency";
import { groupTransactionsByDay } from "@/project-library/dataTransfer/dailyGroups";
import type {
  Account,
  Category,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";

/**
 * 把一串交易依日期分組列出（點一下修改、左滑刪除，跟明細頁相同）。專案頁的交易區塊、分類明細彈窗共用。
 * 日小計跟報表同一條規則：換算主幣別（缺匯率不計入），轉帳不計入。
 * 交易不全在今年時日期標題加年份（專案、報表期間常跨年）。
 */
export function DayGroupedTransactionList({
  transactions,
  accountsById,
  categoriesById,
  projectsById,
}: {
  transactions: readonly Transaction[];
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  /** 傳空的 Map 就不在每一列顯示專案名稱（例如專案頁本身） */
  projectsById: ReadonlyMap<ID, Project>;
}) {
  const groups = groupTransactionsByDay(
    transactions,
    undefined,
    (txs) => sumIncomeExpenseInBase(txs, accountsById, appConfig.defaultCurrency).summary,
  );
  const thisYear = String(new Date().getFullYear());
  const showYear = transactions.some((t) => !t.date.startsWith(thisYear));
  return (
    <DailyTransactionList
      groups={groups}
      accountsById={accountsById}
      categoriesById={categoriesById}
      projectsById={projectsById}
      showYear={showYear}
    />
  );
}
