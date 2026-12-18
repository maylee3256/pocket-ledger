"use client";

import { useState } from "react";
import { CategoryDrillPie } from "@/components/Chart/CategoryDrillPie";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { buildCategoryBreakdown } from "@/project-library/dataTransfer/categoryReport";
import type { CategoryKind } from "@/project-library/interface/ledger";
import type { ReportData } from "./useReportData";

const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };

/**
 * 分類圓餅（R02）：所選期間支出或收入的分類占比。
 * 圓餅與子分類下鑽在共用的 components/Chart/CategoryDrillPie（專案報表 R05 也用）；
 * 這裡只管期間資料、支出／收入切換與缺匯率提示；點分類看明細的彈窗也在共用元件裡。
 */
export function CategoryPieSection({ data }: { data: ReportData | undefined }) {
  const currency = appConfig.defaultCurrency;
  const [kind, setKind] = useState<CategoryKind>("expense");

  const breakdown = data
    ? buildCategoryBreakdown(data.transactions, data.categories, data.accounts, kind, currency)
    : undefined;
  // 點分類彈出的明細跟圓餅用同一份（期間內、已套用篩選的）交易
  const detail = data && {
    transactions: data.transactions,
    accountsById: new Map(data.accounts.map((a) => [a.id, a])),
    categoriesById: new Map(data.categories.map((c) => [c.id, c])),
    projectsById: new Map(data.projects.map((p) => [p.id, p])),
  };

  return (
    <section aria-labelledby="category-pie-title" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 id="category-pie-title" className="text-sm font-medium text-muted-foreground">
          分類占比
        </h2>
        <KindToggle value={kind} onChange={setKind} />
      </div>

      {/* key=kind：切換支出／收入時下鑽狀態回第一層 */}
      <CategoryDrillPie
        key={kind}
        breakdown={breakdown}
        categories={data?.categories ?? []}
        kind={kind}
        currency={currency}
        emptyText={data ? `這段期間沒有${KIND_LABEL[kind]}` : "載入中…"}
        detail={detail}
      />

      {!!breakdown?.missingRateCount && (
        <p className="text-center text-xs text-muted-foreground">
          {breakdown.missingRateCount} 筆外幣{KIND_LABEL[kind]}缺匯率未計入
        </p>
      )}
    </section>
  );
}

function KindToggle({
  value,
  onChange,
}: {
  value: CategoryKind;
  onChange: (kind: CategoryKind) => void;
}) {
  return (
    <div role="group" aria-label="支出或收入" className="inline-flex rounded-lg bg-muted p-0.5">
      {(["expense", "income"] as const).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => onChange(k)}
          className={cn(
            "h-7 touch-manipulation rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            value === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
          )}
        >
          {KIND_LABEL[k]}
        </button>
      ))}
    </div>
  );
}
