"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import {
  buildOverview,
  statRange,
  topExpenses,
  type OverviewKey,
  type StatReport,
} from "@/project-library/dataTransfer/customReport";
import { CategoryPieSection } from "./CategoryPieSection";
import { ReportFilterBar } from "./ReportFilterBar";
import { SegmentedToggle } from "./SegmentedToggle";
import { TagRankingSection } from "./TagRankingSection";
import { useReportData, type ReportData } from "./useReportData";

const UNIT_OPTIONS = [
  { value: "month", label: "月" },
  { value: "year", label: "年" },
  { value: "custom", label: "自訂" },
] as const;

/** 統計報表：期間、篩選 → 總覽、分類占比、標籤排行、最大支出 */
export function StatReportView({
  report,
  onChange,
}: {
  report: StatReport;
  onChange: (report: StatReport) => void;
}) {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);
  const range = statRange(report, month);
  const data = useReportData(range, report.filter);
  const step = report.unit === "year" ? 12 : 1;
  const slash = (date?: string) => date?.replaceAll("-", "/") ?? "不限";

  return (
    <>
      <div className="space-y-2">
        <div className="flex justify-center">
          <SegmentedToggle
            label="期間單位"
            options={UNIT_OPTIONS}
            value={report.unit}
            onChange={(unit) =>
              // 切到自訂時先帶入目前看的期間
              onChange({ ...report, unit, ...(unit === "custom" ? range : {}) })
            }
          />
        </div>
        {report.unit === "custom" ? (
          <div className="flex items-center gap-1">
            {(["from", "to"] as const).map((side) => (
              <Input
                key={side}
                type="date"
                aria-label={side === "from" ? "起日" : "訖日"}
                value={report[side] ?? ""}
                onChange={(e) => onChange({ ...report, [side]: e.target.value || undefined })}
                className="h-10 min-w-0 flex-1 text-base"
              />
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between">
            <Button
              variant="ghost"
              size="icon"
              aria-label="上一期"
              onClick={() => shiftMonth(-step)}
            >
              <ChevronLeft />
            </Button>
            <span className="text-sm font-medium tabular-nums" aria-live="polite">
              {slash(range.from)} – {slash(range.to)}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="下一期"
              onClick={() => shiftMonth(step)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
        <ReportFilterBar
          filter={report.filter}
          data={data}
          onChange={(filter) => onChange({ ...report, filter })}
        />
      </div>

      <OverviewSection data={data} />
      <CategoryPieSection data={data} />
      <TagRankingSection data={data} filter={report.filter} />
      <TopSection data={data} />
    </>
  );
}

const ROW_STYLE: Record<OverviewKey, { bar: string; tone?: "income" | "expense" }> = {
  expense: { bar: "bg-expense", tone: "expense" },
  income: { bar: "bg-income", tone: "income" },
  transfer: { bar: "bg-muted-foreground" },
  debt: { bar: "bg-muted-foreground" },
};

function OverviewSection({ data }: { data: ReportData | undefined }) {
  const currency = appConfig.defaultCurrency;
  const overview = data ? buildOverview(data.transactions, data.accounts, currency) : undefined;
  const max = Math.max(1, ...(overview?.rows.map((r) => Math.abs(r.amount)) ?? []));

  return (
    <section aria-labelledby="overview-title" className="space-y-2">
      <h2 id="overview-title" className="text-sm font-medium text-muted-foreground">
        總覽
      </h2>
      <div className="rounded-xl border bg-card p-3">
        {overview ? (
          <dl className="space-y-2 text-sm">
            {overview.rows.map((row) => (
              <div key={row.key} className="flex items-center gap-2">
                <dt className="w-16 shrink-0">{row.label}</dt>
                <dd className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="w-12 shrink-0 rounded-full bg-muted text-center text-xs tabular-nums">
                    {row.count}
                  </span>
                  <span aria-hidden className="min-w-0 flex-1">
                    <span
                      className={cn("block h-1.5 rounded-full", ROW_STYLE[row.key].bar)}
                      style={{ width: `${(Math.abs(row.amount) / max) * 100}%` }}
                    />
                  </span>
                  <Money
                    amount={row.amount}
                    currency={currency}
                    tone={ROW_STYLE[row.key].tone}
                    className="shrink-0 text-right"
                  />
                </dd>
              </div>
            ))}
            <div className="flex justify-between border-t pt-2 font-semibold">
              <dt>結餘（{overview.count} 筆）</dt>
              <dd>
                <Money amount={overview.net} currency={currency} tone="signed" showPlus />
              </dd>
            </div>
          </dl>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">載入中…</p>
        )}
      </div>
      <p className="text-center text-xs text-muted-foreground">
        結餘只算收入減支出
        {overview?.missingRateCount ? `・${overview.missingRateCount} 筆外幣缺匯率未計入` : ""}
      </p>
    </section>
  );
}

function TopSection({ data }: { data: ReportData | undefined }) {
  const currency = appConfig.defaultCurrency;
  const top = data ? topExpenses(data.transactions, data.accounts, currency) : [];
  if (top.length === 0) return null;

  return (
    <section aria-labelledby="top-title" className="space-y-2">
      <h2 id="top-title" className="text-sm font-medium text-muted-foreground">
        支出 TOP 3
      </h2>
      <ol className="divide-y rounded-xl border bg-card px-3">
        {top.map(({ transaction, amount }) => {
          const category = data?.categories.find((c) => c.id === transaction.categoryId);
          return (
            <li key={transaction.id} className="flex items-center gap-3 py-2 text-sm">
              <CategoryIcon name={category?.icon} className="size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate">{transaction.note || category?.name || "未分類"}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {transaction.date.replaceAll("-", "/")}
                </p>
              </div>
              <Money amount={amount} currency={currency} tone="expense" />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
