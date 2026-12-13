"use client";

import { CategoryDrillPie } from "@/components/Chart/CategoryDrillPie";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { Money } from "@/components/Money/Money";
import { appConfig } from "@/project-library/config/appConfig";
import type { CategoryBreakdown } from "@/project-library/dataTransfer/categoryReport";
import { formatCompactAmountForDisplay } from "@/project-library/dataTransfer/money";
import {
  projectCategoryBreakdown,
  projectTimeline,
  type ProjectTimelineBucket,
  type TimelineUnit,
} from "@/project-library/dataTransfer/projectReport";
import type { Category } from "@/project-library/interface/ledger";
import type { ProjectDetailData } from "./ProjectDetail";

/**
 * 專案報表（R05）：專案頁總覽下方的「分類支出」圓餅與「時間分布」長條。
 * 數字規則在 dataTransfer/projectReport.ts，跟上方總覽同一套換算，兩張圖的加總都等於總支出。
 * 圓餅直接用報表頁 R02 的共用元件 CategoryDrillPie（8 色不循環、超過併成「其他」、下方列表兼圖例），
 * 點主分類可展開到子分類（含「未細分」），子分類加總等於主分類。沒有支出時整個區塊不顯示（上方總覽已經寫 0）。
 */
export function ProjectReportSection({ data }: { data: ProjectDetailData }) {
  const currency = appConfig.defaultCurrency;
  const { project, transactions, accountsById, categoriesById } = data;
  const breakdown = projectCategoryBreakdown(
    project.id,
    transactions,
    [...categoriesById.values()],
    [...accountsById.values()],
    currency,
  );
  const timeline = projectTimeline(project.id, transactions, accountsById, currency);
  if (breakdown.total <= 0) return null;

  return (
    <>
      <CategorySection
        breakdown={breakdown}
        categories={[...categoriesById.values()]}
        currency={currency}
      />
      <TimelineSection unit={timeline.unit} buckets={timeline.buckets} currency={currency} />
    </>
  );
}

function CategorySection({
  breakdown,
  categories,
  currency,
}: {
  breakdown: CategoryBreakdown;
  categories: Category[];
  currency: string;
}) {
  return (
    <section aria-labelledby="project-category-title" className="space-y-2">
      <h2 id="project-category-title" className="px-1 text-sm font-semibold">
        分類支出
      </h2>
      <CategoryDrillPie
        breakdown={breakdown}
        categories={categories}
        kind="expense"
        currency={currency}
        emptyText="這個專案沒有支出"
        chartClassName="h-52"
      />
    </section>
  );
}

const UNIT_LABEL: Record<TimelineUnit, string> = { day: "逐日", month: "逐月" };

/** 軸上的短標籤：日 "10/2"、月 "26/10" */
function bucketLabel(bucket: ProjectTimelineBucket, unit: TimelineUnit): string {
  const [y, m, d] = bucket.from.split("-");
  return unit === "day" ? `${Number(m)}/${Number(d)}` : `${y.slice(2)}/${Number(m)}`;
}

function TimelineSection({
  unit,
  buckets,
  currency,
}: {
  unit: TimelineUnit;
  buckets: ProjectTimelineBucket[];
  currency: string;
}) {
  const withExpense = buckets.filter((b) => b.expense > 0);

  const buildOption = ({ theme, amountLabel, hidden }: ChartContext) => ({
    grid: { left: 8, right: 8, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const b = buckets[params[0]?.dataIndex ?? -1];
        if (!b) return "";
        const when = unit === "day" ? b.from : b.from.slice(0, 7);
        return `${when}<br/>支出 ${amountLabel(b.expense, currency)}`;
      },
    },
    xAxis: {
      type: "category",
      data: buckets.map((b) => bucketLabel(b, unit)),
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
      axisLabel: { color: theme.mutedText, fontSize: 10, hideOverlap: true },
    },
    yAxis: {
      type: "value",
      splitNumber: 3,
      splitLine: { lineStyle: { color: theme.border } },
      axisLabel: {
        color: theme.mutedText,
        fontSize: 10,
        formatter: (v: number) => formatCompactAmountForDisplay(v, currency, hidden),
      },
    },
    series: [
      {
        type: "bar",
        data: buckets.map((b) => b.expense),
        barMaxWidth: 24,
        itemStyle: { color: theme.expense, borderRadius: [3, 3, 0, 0] },
      },
    ],
  });

  return (
    <section aria-labelledby="project-timeline-title" className="space-y-2">
      <h2 id="project-timeline-title" className="px-1 text-sm font-semibold">
        時間分布
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          {UNIT_LABEL[unit]}支出
        </span>
      </h2>
      <div className="space-y-2 rounded-xl border bg-card p-3">
        <Chart
          ariaLabel={`專案${UNIT_LABEL[unit]}支出長條圖，有支出的${unit === "day" ? "日期" : "月份"}金額見下方`}
          className="h-44"
          currency={currency}
          notMerge
          buildOption={buildOption}
        />
        <details className="text-sm">
          <summary className="cursor-pointer touch-manipulation py-1 text-xs text-primary">
            {UNIT_LABEL[unit]}數字
          </summary>
          <ul className="mt-1 divide-y text-xs tabular-nums">
            {withExpense.map((b) => (
              <li key={b.key} className="flex justify-between py-1.5">
                <span>{unit === "day" ? b.from : b.key}</span>
                <Money amount={b.expense} currency={currency} tone="expense" />
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}
