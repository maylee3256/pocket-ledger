"use client";

import type { ReactNode } from "react";
import { Money } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import {
  buildMonthlyOverview,
  type MonthlyOverview,
} from "@/project-library/dataTransfer/monthlyReport";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { MonthReportData } from "./ReportsView";

/**
 * 月收支總覽（R01）：收入、支出、結餘、日均支出四張數字卡。
 * 數字全部在 dataTransfer/monthlyReport.ts 算（跟首頁同一套加總，總額會一致），這裡只排版。
 * data 還沒載入時卡片顯示 0，避免版面跳動。
 */
export function MonthlyOverviewSection({ data }: { data: MonthReportData | undefined }) {
  const currency = appConfig.defaultCurrency;
  const overview = data
    ? buildMonthlyOverview(data.month, data.transactions, data.accounts, currency, todayISO())
    : undefined;
  const summary = overview?.summary;

  return (
    <section aria-labelledby="monthly-overview-title" className="space-y-2">
      <h2 id="monthly-overview-title" className="text-sm font-medium text-muted-foreground">
        月收支總覽
      </h2>
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="收入">
          <Money amount={summary?.income ?? 0} currency={currency} tone="income" />
        </StatCard>
        <StatCard label="支出">
          <Money amount={summary?.expense ?? 0} currency={currency} tone="expense" />
        </StatCard>
        <StatCard label="結餘">
          <Money amount={summary?.net ?? 0} currency={currency} tone="signed" />
        </StatCard>
        <StatCard label="日均支出" note={overview && dailyNote(overview)}>
          {overview?.dailyExpense === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <Money amount={overview?.dailyExpense ?? 0} currency={currency} tone="expense" />
          )}
        </StatCard>
      </div>
      <p className="text-center text-xs text-muted-foreground">
        轉帳不計入收支
        {overview?.missingRateCount
          ? `・${overview.missingRateCount} 筆外幣交易缺匯率未計入（到明細點該筆補填匯率）`
          : ""}
      </p>
    </section>
  );
}

/** 日均的分母說明：本月只算到今天，使用者才知道為什麼月初的日均看起來偏高或偏低 */
function dailyNote(overview: MonthlyOverview): string {
  switch (overview.progress) {
    case "current":
      return `本月到今天 ${overview.days} 天`;
    case "past":
      return `整月 ${overview.days} 天`;
    case "future":
      return "尚未開始";
  }
}

function StatCard({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-xl font-semibold">{children}</p>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
