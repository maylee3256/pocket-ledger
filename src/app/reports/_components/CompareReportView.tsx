"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { kindFlow, Money, MoneyFlowProvider } from "@/components/Money/Money";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  buildPeriodStats,
  comparePeriods,
  periodShortLabel,
  periodsRange,
  type CategoryStat,
  type CompareReport,
  excludeCategories,
} from "@/project-library/dataTransfer/customReport";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import { CompareTable } from "./CompareTable";
import { ReportFilterBar } from "./ReportFilterBar";
import { SegmentedToggle } from "./SegmentedToggle";
import { useReportData } from "./useReportData";

const KIND_OPTIONS = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
] as const;
const UNIT_OPTIONS = [
  { value: "month", label: "以月" },
  { value: "year", label: "以年" },
] as const;
const DISPLAY_OPTIONS = [
  { value: "table", label: "表格" },
  { value: "chart", label: "趨勢圖" },
] as const;
const MONTH_LABELS: Record<number, string> = { 3: "近3月", 6: "近半年", 12: "近一年" };
const COUNTS = { month: [3, 6, 12], year: [3, 5, 10] } as const;

/** 比較報表：多個月份或年份並排，各分類的合計與平均；用表格或趨勢圖呈現 */
export function CompareReportView({
  report,
  onChange,
}: {
  report: CompareReport;
  onChange: (report: CompareReport) => void;
}) {
  const currency = appConfig.defaultCurrency;
  const today = todayISO();
  const periods = comparePeriods(report, today);
  const data = useReportData(periodsRange(periods), report.filter);
  const [expanded, setExpanded] = useState<string>();
  // 暫時不納入合計與平均的分類（只在這個畫面有效，不存進報表設定）
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const toggleIncluded = (key: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const fullStats = data
    ? buildPeriodStats(
        data.transactions,
        data.categories,
        data.accounts,
        report.kind,
        currency,
        periods,
        today,
      )
    : undefined;
  const stats = fullStats ? excludeCategories(fullStats, excluded) : undefined;
  const labels = periods.map(periodShortLabel);
  const kindLabel = report.kind === "expense" ? "支出" : "收入";
  const custom = report.from !== undefined || report.to !== undefined;
  const unitLabel = report.unit === "month" ? "月" : "年";

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => {
    const color = report.kind === "income" ? theme.income : theme.expense;
    return {
      grid: { left: 4, right: 8, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "item",
        formatter: (p: { dataIndex: number }) =>
          `${periods[p.dataIndex]?.replace("-", "/")}<br/>${kindLabel} ${amountLabel(stats?.totals[p.dataIndex] ?? 0, currency)}`,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.border } },
        axisLabel: { color: theme.mutedText, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        splitNumber: 3,
        splitLine: { lineStyle: { color: theme.border } },
        axisLabel: {
          color: theme.mutedText,
          fontSize: 11,
          formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
        },
      },
      series: [
        {
          type: "line",
          data: stats?.totals ?? [],
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { color, width: 2 },
          itemStyle: { color },
          areaStyle: { color, opacity: 0.08 },
          markLine: stats
            ? {
                silent: true,
                symbol: "none",
                lineStyle: { color: theme.mutedText, type: "dashed" },
                label: {
                  position: "insideEndTop",
                  color: theme.mutedText,
                  fontSize: 10,
                  formatter: () => `平均 ${amountLabel(stats.average, currency)}`,
                },
                data: [{ yAxis: stats.average }],
              }
            : undefined,
        },
      ],
    };
  };

  return (
    <MoneyFlowProvider flow={kindFlow(report.kind)}>
      <div className="space-y-2">
        <div className="flex flex-wrap justify-center gap-2">
          <SegmentedToggle
            label="支出或收入"
            options={KIND_OPTIONS}
            value={report.kind}
            onChange={(kind) => {
              setExcluded(new Set());
              onChange({ ...report, kind });
            }}
          />
          <SegmentedToggle
            label="比較單位"
            options={UNIT_OPTIONS}
            value={report.unit}
            onChange={(unit) =>
              onChange({ ...report, unit, count: COUNTS[unit][0], from: undefined, to: undefined })
            }
          />
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <SegmentedToggle
            label="比較區間"
            options={[
              ...COUNTS[report.unit].map((n) => ({
                value: n as number,
                label: report.unit === "month" ? MONTH_LABELS[n] : `近 ${n} 年`,
              })),
              { value: 0, label: "自訂" },
            ]}
            value={custom ? 0 : report.count}
            onChange={(count) =>
              onChange(
                count === 0
                  ? { ...report, from: periods[0], to: periods[periods.length - 1] }
                  : { ...report, count, from: undefined, to: undefined },
              )
            }
          />
          <SegmentedToggle
            label="呈現方式"
            options={DISPLAY_OPTIONS}
            value={report.display}
            onChange={(display) => onChange({ ...report, display })}
          />
        </div>
        {custom && (
          <div className="flex items-center gap-1">
            {(["from", "to"] as const).map((side) => (
              <Input
                key={side}
                type={report.unit === "month" ? "month" : "number"}
                inputMode={report.unit === "year" ? "numeric" : undefined}
                aria-label={side === "from" ? "起始期間" : "結束期間"}
                value={report[side] ?? ""}
                onChange={(e) => onChange({ ...report, [side]: e.target.value })}
                className="h-10 min-w-0 flex-1 text-base"
              />
            ))}
          </div>
        )}
        <ReportFilterBar
          filter={report.filter}
          data={data}
          onChange={(filter) => onChange({ ...report, filter })}
        />
      </div>

      <section aria-label={`${kindLabel}比較`} className="space-y-2">
        {stats ? (
          <>
            <div className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-3 text-center">
              <div>
                <p className="text-xs text-muted-foreground">{kindLabel}合計</p>
                <p className="font-semibold">
                  <Money amount={stats.total} currency={currency} />
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {unitLabel}平均（{stats.averagedPeriods} 期）
                </p>
                <p className="font-semibold">
                  <Money amount={stats.average} currency={currency} />
                </p>
              </div>
            </div>

            {report.display === "table" ? (
              <CompareTable
                stats={stats}
                unitLabel={unitLabel}
                excluded={excluded}
                onToggleIncluded={toggleIncluded}
              />
            ) : (
              <>
                <div className="rounded-xl border bg-card p-3">
                  <Chart
                    ariaLabel={`各期${kindLabel}趨勢圖，數字可切到表格查看`}
                    className="h-52"
                    currency={currency}
                    buildOption={buildOption}
                    notMerge
                  />
                </div>
                <div className="rounded-xl border bg-card px-3">
                  {stats.rows.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      這段期間沒有{kindLabel}
                    </p>
                  ) : (
                    <ul className="divide-y">
                      {stats.rows.map((row) => (
                        <CategoryStatRow
                          key={row.key}
                          row={row}
                          open={expanded === row.key}
                          onToggle={() => setExpanded(expanded === row.key ? undefined : row.key)}
                          excluded={excluded}
                          onToggleIncluded={toggleIncluded}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          <p className="rounded-xl border bg-card py-8 text-center text-sm text-muted-foreground">
            載入中…
          </p>
        )}
        <p className="text-center text-xs text-muted-foreground">
          {stats?.missingRateCount ? `・${stats.missingRateCount} 筆外幣缺匯率未計入` : ""}
        </p>
      </section>
    </MoneyFlowProvider>
  );
}

function CategoryStatRow({
  row,
  open,
  onToggle,
  excluded,
  onToggleIncluded,
}: {
  row: CategoryStat;
  open: boolean;
  onToggle: () => void;
  excluded: ReadonlySet<string>;
  onToggleIncluded: (key: string) => void;
}) {
  const included = !excluded.has(row.key);
  const currency = appConfig.defaultCurrency;
  const expandable = row.children.length > 0;
  return (
    <li className="flex items-start gap-2">
      <input
        type="checkbox"
        checked={included}
        onChange={() => onToggleIncluded(row.key)}
        aria-label={`${row.name}納入合計與平均`}
        className="mt-3.5 size-4 shrink-0 accent-primary"
      />
      <div className={cn("min-w-0 flex-1", !included && "opacity-50")}>
        <button
          type="button"
          aria-expanded={expandable ? open : undefined}
          disabled={!expandable}
          onClick={onToggle}
          className="flex w-full items-center gap-2 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <CategoryIcon name={row.icon} className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="shrink-0 text-right">
            <Money amount={row.total} currency={currency} />
            <span className="block text-xs text-muted-foreground">
              平均 <Money amount={row.average} currency={currency} />
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground",
              open && "rotate-180",
              !expandable && "invisible",
            )}
          />
        </button>
        {open && expandable && (
          <ul className="mb-2 divide-y rounded-lg bg-muted/50 px-2 text-xs">
            {row.children.map((child) => (
              <li
                key={child.key}
                className={cn(
                  "flex items-center gap-2 py-1.5",
                  (!included || excluded.has(child.key)) && "opacity-50",
                )}
              >
                <input
                  type="checkbox"
                  checked={included && !excluded.has(child.key)}
                  disabled={!included}
                  onChange={() => onToggleIncluded(child.key)}
                  aria-label={`${child.name}納入合計與平均`}
                  className="size-3.5 shrink-0 accent-primary"
                />
                <span className="min-w-0 flex-1 truncate">{child.name}</span>
                <span className="text-muted-foreground">
                  平均 <Money amount={child.average} currency={currency} />
                </span>
                <Money amount={child.total} currency={currency} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
