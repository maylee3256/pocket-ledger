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
} from "@/project-library/dataTransfer/customReport";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import { todayISO } from "@/project-library/dataTransfer/transactions";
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
const COUNTS = { month: [6, 12, 24], year: [3, 5, 10] } as const;

/** 比較報表：多個月份或年份並排，各分類的總額與平均 */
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
  const stats = data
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
  const labels = periods.map(periodShortLabel);
  const kindLabel = report.kind === "expense" ? "支出" : "收入";
  const custom = report.from !== undefined || report.to !== undefined;

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => ({
    grid: { left: 4, right: 4, top: 8, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "item",
      formatter: (p: { dataIndex: number }) =>
        `${periods[p.dataIndex]?.replace("-", "/")}<br/>${kindLabel} ${amountLabel(stats?.totals[p.dataIndex] ?? 0, currency)}`,
    },
    xAxis: {
      type: "category",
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
        type: "bar",
        barMaxWidth: 20,
        data: stats?.totals ?? [],
        itemStyle: {
          color: report.kind === "income" ? theme.income : theme.expense,
          borderRadius: [3, 3, 0, 0],
        },
      },
    ],
  });

  return (
    <MoneyFlowProvider flow={kindFlow(report.kind)}>
      <>
      <div className="space-y-2">
        <div className="flex flex-wrap justify-center gap-2">
          <SegmentedToggle
            label="支出或收入"
            options={KIND_OPTIONS}
            value={report.kind}
            onChange={(kind) => onChange({ ...report, kind })}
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
        <div className="flex justify-center">
          <SegmentedToggle
            label="比較區間"
            options={[
              ...COUNTS[report.unit].map((n) => ({
                value: n as number,
                label: `近 ${n} ${report.unit === "month" ? "個月" : "年"}`,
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
        <div className="space-y-3 rounded-xl border bg-card p-3">
          {stats ? (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-2 text-center">
                <div>
                  <p className="text-xs text-muted-foreground">{kindLabel}總額</p>
                  <p className="font-semibold">
                    <Money amount={stats.total} currency={currency} />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {report.unit === "month" ? "月" : "年"}平均（{stats.averagedPeriods} 期）
                  </p>
                  <p className="font-semibold">
                    <Money amount={stats.average} currency={currency} />
                  </p>
                </div>
              </div>
              <Chart
                ariaLabel={`各期${kindLabel}長條圖，數字見下方列表`}
                className="h-48"
                currency={currency}
                buildOption={buildOption}
                notMerge
              />
              <PeriodValues periods={periods} values={stats.totals} />
            </>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">載入中…</p>
          )}
        </div>

        {stats && (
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
                    periods={periods}
                    open={expanded === row.key}
                    onToggle={() => setExpanded(expanded === row.key ? undefined : row.key)}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">
          平均從第一筆紀錄的期間算到本期・子分類併入主分類
          {stats?.missingRateCount ? `・${stats.missingRateCount} 筆外幣缺匯率未計入` : ""}
        </p>
      </section>
      </>
    </MoneyFlowProvider>
  );
}

function CategoryStatRow({
  row,
  periods,
  open,
  onToggle,
}: {
  row: CategoryStat;
  periods: string[];
  open: boolean;
  onToggle: () => void;
}) {
  const currency = appConfig.defaultCurrency;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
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
          className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="mb-2 space-y-2 rounded-lg bg-muted/50 p-2">
          <PeriodValues periods={periods} values={row.values} />
          {row.children.length > 0 && (
            <ul className="divide-y border-t text-xs">
              {row.children.map((child) => (
                <li key={child.key} className="flex gap-2 py-1.5">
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
      )}
    </li>
  );
}

/** 各期金額，新到舊 */
function PeriodValues({ periods, values }: { periods: string[]; values: number[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 text-xs">
      {periods
        .map((period, i) => (
          <div key={period} className="flex justify-between py-0.5">
            <dt className="text-muted-foreground tabular-nums">{period.replace("-", "/")}</dt>
            <dd>
              <Money amount={values[i]} currency={appConfig.defaultCurrency} />
            </dd>
          </div>
        ))
        .reverse()}
    </dl>
  );
}
