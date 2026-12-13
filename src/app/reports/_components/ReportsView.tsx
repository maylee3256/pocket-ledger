"use client";

import { useEffect, useState } from "react";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { monthRange, type MonthKey } from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, Transaction } from "@/project-library/interface/ledger";
import { CategoryPieSection } from "./CategoryPieSection";
import { IncomeTrendSection } from "./IncomeTrendSection";
import { MonthlyOverviewSection } from "./MonthlyOverviewSection";
import { NetWorthTrendSection } from "./NetWorthTrendSection";
import { PeriodCompareSection } from "./PeriodCompareSection";
import { ReportMonthSwitcher } from "./ReportMonthSwitcher";
import { TagRankingSection } from "./TagRankingSection";

/**
 * 報表頁各區塊共用的「這個月」資料，查一次、分給各區塊。
 * transactions 是該月全部交易（含轉帳、外幣），加總一律交給 dataTransfer 換算主幣別（T13）。
 */
export interface MonthReportData {
  month: MonthKey;
  transactions: Transaction[];
  accounts: Account[];
  /** 全部分類（含封存），R02 分類圓餅用 */
  categories: Category[];
}

/**
 * 報表頁（R01 起）：上方月份切換（跟首頁共用 LedgerUIStore 的月份），下方由上而下排區塊。
 *
 * 之後的區塊照這個位置加，不必改資料讀取：
 * - R02 分類圓餅（CategoryPieSection）：吃 MonthReportData，放在 MonthlyOverviewSection 下面。
 * - R03 收支趨勢（IncomeTrendSection）：看的是近 6／12 個月，範圍跟單月不同，元件自己查、
 *   只拿 month 當終點，放在 R02 下面。
 * - R04 期間比較（PeriodCompareSection）：兩個期間由使用者選，同樣自己查資料；預設以 month
 *   與上個月比較。
 */
export function ReportsView() {
  const month = useLedgerUIStore((s) => s.month);
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<MonthReportData>();

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listTransactions(monthRange(month)),
      source.listCategories(),
    ])
      .then(([accounts, transactions, categories]) => {
        if (!cancelled) setLoaded({ month, transactions, accounts, categories });
      })
      .catch((e: unknown) => console.error("讀取報表資料失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  // 切換月份時不顯示上個月的數字，避免標題與內容對不上
  const current = loaded?.month === month ? loaded : undefined;

  return (
    <div className="space-y-4 p-4">
      <ReportMonthSwitcher />
      <MonthlyOverviewSection data={current} />
      <CategoryPieSection data={current} />
      <TagRankingSection data={current} />
      <IncomeTrendSection month={month} />
      <PeriodCompareSection month={month} />
      <NetWorthTrendSection />
    </div>
  );
}
