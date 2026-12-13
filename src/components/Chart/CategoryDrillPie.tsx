"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import {
  foldSmallShares,
  OTHER_KEY,
  sharePercent,
  UNCATEGORIZED_KEY,
  type CategoryBreakdown,
  type CategoryShare,
} from "@/project-library/dataTransfer/categoryReport";
import type { Category, CategoryKind } from "@/project-library/interface/ledger";
import { Chart, type ChartContext } from "./Chart";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { CHART_SERIES_COUNT, seriesColor, type ChartTheme } from "./chartTheme";
import { echarts, type ECElementEvent } from "./echarts";

const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };

/**
 * 分類圓餅（含子分類下鑽），報表頁 R02 與專案頁 R05 共用。
 * - 點主分類（扇區或下方列表）展開成該主分類的子分類圓餅（含「未細分」）；「全部分類」回上一層。
 * - 手機沒有 hover：點扇區顯示 tooltip（金額與占比），下方列表同時列出每一類的金額（<Money>）。
 * - 隱藏金額時中心與 tooltip 都走 amountLabel，不露數字。
 * - 加總規則在 dataTransfer/categoryReport.ts；分類色依金額排名固定指派 8 色，超過 8 類併成「其他」。
 * 換 kind 或換資料範圍想回第一層時，由呼叫端換 key 重置下鑽狀態。
 */
export function CategoryDrillPie({
  breakdown,
  categories,
  kind,
  currency,
  emptyText,
  chartClassName = "h-56",
}: {
  breakdown: CategoryBreakdown | undefined;
  /** 用來查各扇區的分類色 */
  categories: readonly Category[];
  kind: CategoryKind;
  currency: string;
  /** 沒有金額時顯示的文字 */
  emptyText: string;
  chartClassName?: string;
}) {
  const [drillKey, setDrillKey] = useState<string>();

  // 資料變動後若該主分類沒有子分類資料，自動回到第一層
  const parent = breakdown?.slices.find((s) => s.key === drillKey && s.children.length > 0);
  const levelShares = parent ? parent.children : (breakdown?.slices ?? []);
  const levelTotal = parent ? parent.amount : (breakdown?.total ?? 0);
  const pieShares = foldSmallShares(levelShares, CHART_SERIES_COUNT);
  const folded = pieShares.length < levelShares.length;
  const centerLabel = parent ? parent.name : `${KIND_LABEL[kind]}合計`;

  const byId = new Map(categories.map((c) => [c.id, c]));
  /** 主分類用分類色；子分類只有自己選過色才用。其餘（未分類、未細分）回 undefined，用圖表色 */
  function ownColor(share: CategoryShare): string | undefined {
    const category = share.categoryId ? byId.get(share.categoryId) : undefined;
    if (!category) return undefined;
    return parent ? category.color : categoryColor(category);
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
        // T12：退款多於當期支出的分類淨額是負的，圓餅畫不出來，只在下方列表列出
        data: pieShares
          .map((share, i) => ({
            key: share.key,
            name: share.name,
            value: share.amount,
            itemStyle: { color: ownColor(share) ?? colorOf(theme, share, i) },
          }))
          .filter((item) => item.value > 0),
      },
    ],
  });

  return (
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
            className={chartClassName}
            currency={currency}
            buildOption={buildOption}
            onEvents={{ click: onSliceClick }}
          />
          <ShareList
            shares={levelShares}
            colorFor={ownColor}
            total={levelTotal}
            coloredCount={folded ? CHART_SERIES_COUNT - 1 : pieShares.length}
            currency={currency}
            onDrill={parent ? undefined : drillInto}
          />
        </>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
      )}
    </div>
  );
}

function colorOf(theme: ChartTheme, share: CategoryShare, index: number): string {
  return share.key === OTHER_KEY ? theme.other : seriesColor(theme, index);
}

/** 圖下方的列表：兼當圖例與數值表，每列顯示色點、名稱、占比、金額；有子分類的可點進去 */
function ShareList({
  shares,
  colorFor,
  total,
  coloredCount,
  currency,
  onDrill,
}: {
  shares: CategoryShare[];
  colorFor: (share: CategoryShare) => string | undefined;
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
            <ColorDot color={colorFor(share)} index={i} colored={i < coloredCount} />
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
function ColorDot({
  color,
  index,
  colored,
}: {
  color: string | undefined;
  index: number;
  colored: boolean;
}) {
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={{
        backgroundColor: color ?? (colored ? `var(--chart-${index + 1})` : "var(--chart-other)"),
      }}
    />
  );
}
