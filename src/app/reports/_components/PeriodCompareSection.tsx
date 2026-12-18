"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { CHART_SERIES_COUNT } from "@/components/Chart/chartTheme";
import { echarts } from "@/components/Chart/echarts";
import { kindFlow, Money, MoneyFlowProvider } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { UNCATEGORIZED_KEY } from "@/project-library/dataTransfer/categoryReport";
import { addMonths, type MonthKey } from "@/project-library/dataTransfer/dailyGroups";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import {
  buildPeriodComparison,
  normalizePeriod,
  periodDays,
  periodLabel,
  periodOfMonth,
  wholeMonthOf,
  type CategoryDelta,
  type ReportPeriod,
} from "@/project-library/dataTransfer/periodCompare";
import type {
  Account,
  Category,
  CategoryKind,
  Transaction,
} from "@/project-library/interface/ledger";
import { SegmentedToggle } from "./SegmentedToggle";

const KIND_OPTIONS = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
] as const satisfies readonly { value: CategoryKind; label: string }[];
const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };

interface CompareData {
  key: string;
  accounts: Account[];
  categories: Category[];
  a: Transaction[];
  b: Transaction[];
}

/**
 * 期間比較（R04）：任選兩個期間（整月或自訂日期區間），比較各分類支出或收入的增減。
 * - 預設 A = 報表頁目前月份的上個月、B = 目前月份；使用者改過期間後就不再跟著月份切換。
 * - 加總在 dataTransfer/periodCompare.ts（每個期間各自走 R02 的分類加總，子分類併入主分類）。
 * - 圖：增減幅度最大的前幾個主分類，橫向長條（右增左減）；下方列表列出全部分類，
 *   有子分類的可點開看子分類增減。
 */
export function PeriodCompareSection({ month }: { month: MonthKey }) {
  const currency = appConfig.defaultCurrency;
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [kind, setKind] = useState<CategoryKind>("expense");
  const [picked, setPicked] = useState<{ a: ReportPeriod; b: ReportPeriod }>();
  const [loaded, setLoaded] = useState<CompareData>();
  const [expanded, setExpanded] = useState<string>();

  const periodA = normalizePeriod(picked?.a ?? periodOfMonth(addMonths(month, -1)));
  const periodB = normalizePeriod(picked?.b ?? periodOfMonth(month));
  const key = `${periodA.from}/${periodA.to}/${periodB.from}/${periodB.to}`;

  // periodA／B 每次 render 都是新物件，依賴改用其中的日期字串
  const { from: aFrom, to: aTo } = periodA;
  const { from: bFrom, to: bTo } = periodB;
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listTransactions({ from: aFrom, to: aTo }),
      source.listTransactions({ from: bFrom, to: bTo }),
    ])
      .then(([accounts, categories, a, b]) => {
        if (!cancelled) setLoaded({ key, accounts, categories, a, b });
      })
      .catch((e: unknown) => console.error("讀取期間比較資料失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, key, aFrom, aTo, bFrom, bTo]);

  const current = loaded?.key === key ? loaded : undefined;
  const comparison = current
    ? buildPeriodComparison(
        current.a,
        current.b,
        current.categories,
        current.accounts,
        kind,
        currency,
      )
    : undefined;
  const labelA = periodLabel(periodA);
  const labelB = periodLabel(periodB);
  // 圖只畫有變動的前幾名，避免 390 寬的螢幕塞太多列；完整的在列表
  const chartRows = (comparison?.rows ?? [])
    .filter((r) => r.diff !== 0)
    .slice(0, CHART_SERIES_COUNT);
  const daysA = periodDays(periodA);
  const daysB = periodDays(periodB);

  function changePeriod(side: "a" | "b", next: ReportPeriod) {
    setPicked({ a: periodA, b: periodB, [side]: next });
  }

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => ({
    grid: { left: 4, right: 12, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "item",
      formatter: (p: { dataIndex: number }) => {
        const row = chartRows[p.dataIndex];
        if (!row) return "";
        return [
          echarts.format.encodeHTML(row.name),
          `${labelA}：${amountLabel(row.a, currency)}`,
          `${labelB}：${amountLabel(row.b, currency)}`,
          `增減：${row.diff > 0 && !hidden ? "+" : ""}${amountLabel(row.diff, currency)}`,
        ].join("<br/>");
      },
    },
    xAxis: {
      type: "value",
      splitNumber: 3,
      splitLine: { lineStyle: { color: theme.border } },
      axisLabel: {
        color: theme.mutedText,
        fontSize: 11,
        hideOverlap: true,
        formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
      },
    },
    yAxis: {
      type: "category",
      // 最大的放最上面
      inverse: true,
      data: chartRows.map((r) => r.name),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: theme.border } },
      axisLabel: { color: theme.text, fontSize: 12, width: 72, overflow: "truncate" },
    },
    series: [
      {
        type: "bar",
        barMaxWidth: 14,
        data: chartRows.map((r) => ({
          value: r.diff,
          itemStyle: {
            color: kind === "income" ? theme.income : theme.expense,
            borderRadius: r.diff > 0 ? [0, 3, 3, 0] : [3, 0, 0, 3],
          },
        })),
      },
    ],
  });

  return (
    <MoneyFlowProvider flow={kindFlow(kind)}>
      <section aria-labelledby="period-compare-title" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 id="period-compare-title" className="text-sm font-medium text-muted-foreground">
          期間比較
        </h2>
        <SegmentedToggle
          label="支出或收入"
          options={KIND_OPTIONS}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setExpanded(undefined);
          }}
        />
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-3">
        <PeriodPicker name="A" value={periodA} onChange={(p) => changePeriod("a", p)} />
        <PeriodPicker name="B" value={periodB} onChange={(p) => changePeriod("b", p)} />

        {comparison ? (
          <>
            <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-2 text-center">
              <Stat label={`A ${labelA}`}>
                <Money amount={comparison.total.a} currency={currency} />
              </Stat>
              <Stat label={`B ${labelB}`}>
                <Money amount={comparison.total.b} currency={currency} />
              </Stat>
              <Stat
                label={`增減${percentText(comparison.total.changePercent, comparison.total.diff)}`}
              >
                <Money amount={comparison.total.diff} currency={currency} tone="signed" />
              </Stat>
            </div>
            {daysA !== daysB && !(wholeMonthOf(periodA) && wholeMonthOf(periodB)) && (
              <p className="text-center text-xs text-muted-foreground">
                兩段天數不同（A {daysA} 天、B {daysB} 天），金額直接相比
              </p>
            )}

            {comparison.rows.length > 0 ? (
              <>
                {chartRows.length > 0 && (
                  <Chart
                    ariaLabel={`${labelA} 與 ${labelB} 各${KIND_LABEL[kind]}分類增減長條圖，數字見下方列表`}
                    // 每列約 32px，高度跟著列數，不留大片空白
                    style={{ height: chartRows.length * 32 + 32 }}
                    currency={currency}
                    buildOption={buildOption}
                    notMerge
                  />
                )}
                <DeltaList
                  rows={comparison.rows}
                  currency={currency}
                  expanded={expanded}
                  onToggle={(k) => setExpanded(expanded === k ? undefined : k)}
                />
              </>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                兩個期間都沒有{KIND_LABEL[kind]}
              </p>
            )}
          </>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">載入中…</p>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground">
        增減 = B − A・子分類併入主分類
        {comparison && comparison.a.missingRateCount + comparison.b.missingRateCount > 0
          ? `・${comparison.a.missingRateCount + comparison.b.missingRateCount} 筆外幣${KIND_LABEL[kind]}缺匯率未計入`
          : ""}
      </p>
      </section>
    </MoneyFlowProvider>
  );
}

function percentText(percent: number | null, diff: number): string {
  if (percent === null) return diff > 0 ? "（新增）" : "";
  return `（${percent > 0 ? "+" : ""}${percent}%）`;
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-sm font-semibold">{children}</p>
    </div>
  );
}

type PickerMode = "month" | "custom";

/** 一個期間的選擇：整月（type=month）或自訂起訖日（type=date）；iOS Safari 都是原生滾輪選單 */
function PeriodPicker({
  name,
  value,
  onChange,
}: {
  name: string;
  value: ReportPeriod;
  onChange: (period: ReportPeriod) => void;
}) {
  const id = useId();
  const month = wholeMonthOf(value);
  const [mode, setMode] = useState<PickerMode>(month ? "month" : "custom");
  const inputClass =
    "h-9 min-w-0 rounded-lg border border-input bg-transparent px-2 text-base tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${id}-name`}>
      <span
        id={`${id}-name`}
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
        aria-label={`期間 ${name}`}
      >
        {name}
      </span>
      <SegmentedToggle
        label={`期間 ${name} 的選法`}
        options={[
          { value: "month", label: "月" },
          { value: "custom", label: "自訂" },
        ]}
        value={mode}
        onChange={(next) => {
          setMode(next);
          // 切回整月：取起日所在的月份
          if (next === "month") onChange(periodOfMonth(value.from.slice(0, 7)));
        }}
      />
      {mode === "month" ? (
        <input
          type="month"
          aria-label={`期間 ${name} 月份`}
          value={month ?? value.from.slice(0, 7)}
          onChange={(e) => e.target.value && onChange(periodOfMonth(e.target.value))}
          className={cn(inputClass, "flex-1")}
        />
      ) : (
        // 自訂起訖放第二行：兩個日期欄並排在 390 寬的同一行會被截斷
        <div className="flex basis-full items-center gap-1 pl-8">
          <input
            type="date"
            aria-label={`期間 ${name} 起日`}
            value={value.from}
            onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to })}
            className={cn(inputClass, "w-0 flex-1")}
          />
          <span className="text-xs text-muted-foreground">–</span>
          <input
            type="date"
            aria-label={`期間 ${name} 訖日`}
            value={value.to}
            onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value })}
            className={cn(inputClass, "w-0 flex-1")}
          />
        </div>
      )}
    </div>
  );
}

/** 全部分類的增減列表；有子分類的主分類可點開 */
function DeltaList({
  rows,
  currency,
  expanded,
  onToggle,
}: {
  rows: CategoryDelta[];
  currency: string;
  expanded?: string;
  onToggle?: (key: string) => void;
}) {
  return (
    <ul className="divide-y">
      {rows.map((row) => {
        const canExpand = !!onToggle && row.children.length > 0;
        const open = canExpand && expanded === row.key;
        const content = (
          <DeltaRow row={row} currency={currency} canExpand={canExpand} open={open} />
        );
        return (
          <li key={row.key}>
            {canExpand ? (
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${row.name}，${open ? "收合" : "展開"}子分類`}
                onClick={() => onToggle(row.key)}
                className="w-full touch-manipulation text-left"
              >
                {content}
              </button>
            ) : (
              content
            )}
            {open && (
              <div className="mb-2 ml-6 rounded-lg bg-muted/50 px-2">
                <DeltaList rows={row.children} currency={currency} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DeltaRow({
  row,
  currency,
  canExpand,
  open,
}: {
  row: CategoryDelta;
  currency: string;
  canExpand: boolean;
  open: boolean;
}) {
  return (
    <div className="flex items-center gap-2 py-2 text-sm">
      <CategoryIcon
        name={row.key === UNCATEGORIZED_KEY ? undefined : row.icon}
        className="size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate">{row.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          <Money amount={row.a} currency={currency} /> →{" "}
          <Money amount={row.b} currency={currency} />
        </p>
      </div>
      <div className="shrink-0 text-right">
        <Money amount={row.diff} currency={currency} tone="signed" />
        <p className="text-xs text-muted-foreground tabular-nums">
          {row.changePercent === null
            ? row.diff > 0
              ? "新增"
              : "—"
            : `${row.changePercent > 0 ? "+" : ""}${row.changePercent}%`}
        </p>
      </div>
      <ChevronDown
        className={cn(
          "size-4 shrink-0 text-muted-foreground transition-transform",
          !canExpand && "invisible",
          open && "rotate-180",
        )}
        aria-hidden
      />
    </div>
  );
}
