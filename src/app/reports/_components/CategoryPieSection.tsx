"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Chart, type ChartContext } from "@/components/Chart/Chart";
import { CHART_SERIES_COUNT, seriesColor, type ChartTheme } from "@/components/Chart/chartTheme";
import { echarts, type ECElementEvent } from "@/components/Chart/echarts";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  buildCategoryBreakdown,
  foldSmallShares,
  OTHER_KEY,
  sharePercent,
  UNCATEGORIZED_KEY,
  type CategoryShare,
} from "@/project-library/dataTransfer/categoryReport";
import type { CategoryKind } from "@/project-library/interface/ledger";
import type { MonthReportData } from "./ReportsView";

const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };

/**
 * 分類圓餅（R02）：本月支出或收入的分類占比。
 * - 點主分類（扇區或下方列表）展開成該主分類的子分類圓餅；「全部分類」回上一層。
 * - 手機沒有 hover：點扇區顯示 tooltip（金額與占比），下方列表同時列出每一類的金額（<Money>）。
 * - 加總規則在 dataTransfer/categoryReport.ts（跟 R01 同一套換算，總額一致）。
 * - 分類色依金額排名固定指派 8 色，不循環；超過 8 類時圓餅把較小的併成「其他」（灰），列表仍逐一列出。
 */
export function CategoryPieSection({ data }: { data: MonthReportData | undefined }) {
  const currency = appConfig.defaultCurrency;
  const [kind, setKind] = useState<CategoryKind>("expense");
  const [drillKey, setDrillKey] = useState<string>();

  const breakdown = data
    ? buildCategoryBreakdown(data.transactions, data.categories, data.accounts, kind, currency)
    : undefined;
  // 換月份後若該主分類這個月沒有子分類資料，自動回到第一層
  const parent = breakdown?.slices.find((s) => s.key === drillKey && s.children.length > 0);
  const levelShares = parent ? parent.children : (breakdown?.slices ?? []);
  const levelTotal = parent ? parent.amount : (breakdown?.total ?? 0);
  const pieShares = foldSmallShares(levelShares, CHART_SERIES_COUNT);
  const folded = pieShares.length < levelShares.length;
  const centerLabel = parent ? parent.name : `${KIND_LABEL[kind]}合計`;

  function changeKind(next: CategoryKind) {
    setKind(next);
    setDrillKey(undefined);
  }

  function drillInto(share: CategoryShare) {
    if (!parent && share.children.length > 0) setDrillKey(share.key);
  }

  function onSliceClick(event: ECElementEvent) {
    const key = (event.data as { key?: string } | undefined)?.key;
    const share = levelShares.find((s) => s.key === key);
    if (share) drillInto(share);
  }

  const buildOption = ({ theme, amountLabel }: ChartContext) => ({
    title: {
      text: centerLabel,
      subtext: amountLabel(levelTotal, currency),
      left: "center",
      top: "middle",
      itemGap: 4,
      textStyle: { color: theme.mutedText, fontSize: 12, fontWeight: "normal" as const },
      subtextStyle: { color: theme.text, fontSize: 16, fontWeight: "bold" as const },
    },
    tooltip: {
      trigger: "item",
      formatter: (p: { name: string; value: number }) =>
        // 分類名稱是使用者輸入的，進 HTML tooltip 前要跳脫
        `${echarts.format.encodeHTML(p.name)}<br/>${amountLabel(p.value, currency)}（${sharePercent(p.value, levelTotal)}%）`,
    },
    series: [
      {
        type: "pie",
        radius: ["58%", "88%"],
        avoidLabelOverlap: true,
        label: { show: false },
        labelLine: { show: false },
        // 扇區之間用卡片底色留 2px 縫，看起來像分隔
        itemStyle: { borderColor: theme.surface, borderWidth: 2, borderRadius: 4 },
        emphasis: { scale: true, scaleSize: 6 },
        // T12：退款多於當月支出的分類淨額是負的，圓餅畫不出來，只在下方列表列出
        data: pieShares
          .map((share, i) => ({
            key: share.key,
            name: share.name,
            value: share.amount,
            itemStyle: { color: colorOf(theme, share, i) },
          }))
          .filter((item) => item.value > 0),
      },
    ],
  });

  return (
    <section aria-labelledby="category-pie-title" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 id="category-pie-title" className="text-sm font-medium text-muted-foreground">
          分類占比
        </h2>
        <KindToggle value={kind} onChange={changeKind} />
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-3">
        {parent && (
          <button
            type="button"
            onClick={() => setDrillKey(undefined)}
            className="flex touch-manipulation items-center gap-0.5 text-sm text-primary"
          >
            <ChevronLeft className="size-4" aria-hidden />
            全部{KIND_LABEL[kind]}分類
          </button>
        )}

        {levelTotal > 0 ? (
          <>
            <Chart
              ariaLabel={`${centerLabel}的分類占比圓餅圖，各分類金額見下方列表`}
              className="h-56"
              currency={currency}
              buildOption={buildOption}
              onEvents={{ click: onSliceClick }}
            />
            <ShareList
              shares={levelShares}
              total={levelTotal}
              coloredCount={folded ? CHART_SERIES_COUNT - 1 : pieShares.length}
              currency={currency}
              onDrill={parent ? undefined : drillInto}
            />
          </>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {data ? `這個月沒有${KIND_LABEL[kind]}` : "載入中…"}
          </p>
        )}
      </div>

      {!!breakdown?.missingRateCount && (
        <p className="text-center text-xs text-muted-foreground">
          {breakdown.missingRateCount} 筆外幣{KIND_LABEL[kind]}缺匯率未計入
        </p>
      )}
    </section>
  );
}

function colorOf(theme: ChartTheme, share: CategoryShare, index: number): string {
  return share.key === OTHER_KEY ? theme.other : seriesColor(theme, index);
}

/** 圖下方的列表：兼當圖例與數值表，每列顯示色點、名稱、占比、金額；有子分類的可點進去 */
function ShareList({
  shares,
  total,
  coloredCount,
  currency,
  onDrill,
}: {
  shares: CategoryShare[];
  total: number;
  coloredCount: number;
  currency: string;
  onDrill?: (share: CategoryShare) => void;
}) {
  return (
    <ul className="divide-y">
      {shares.map((share, i) => {
        const canDrill = !!onDrill && share.children.length > 0;
        const content = (
          <>
            <ColorDot index={i} colored={i < coloredCount} />
            <CategoryIcon
              name={share.key === UNCATEGORIZED_KEY ? undefined : share.icon}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate text-left">{share.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {sharePercent(share.amount, total)}%
            </span>
            <Money amount={share.amount} currency={currency} className="w-24 text-right" />
            <ChevronRight
              className={cn("size-4 shrink-0 text-muted-foreground", !canDrill && "invisible")}
              aria-hidden
            />
          </>
        );
        return (
          <li key={share.key}>
            {canDrill ? (
              <button
                type="button"
                onClick={() => onDrill(share)}
                aria-label={`${share.name}，展開子分類`}
                className="flex w-full touch-manipulation items-center gap-2 py-2 text-sm"
              >
                {content}
              </button>
            ) : (
              <div className="flex items-center gap-2 py-2 text-sm">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 列表的色點跟扇區同色（CSS 變數直接用，不必經過 ChartTheme） */
function ColorDot({ index, colored }: { index: number; colored: boolean }) {
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: colored ? `var(--chart-${index + 1})` : "var(--chart-other)" }}
    />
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
