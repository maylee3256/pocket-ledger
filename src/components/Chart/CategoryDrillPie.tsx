"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { BottomSheet, BottomSheetBody } from "@/components/BottomSheet/BottomSheet";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { kindFlow, Money, MoneyFlowProvider } from "@/components/Money/Money";
import { DayGroupedTransactionList } from "@/components/TransactionList/DayGroupedTransactionList";
import { cn } from "@/libs/shared-library/utils";
import {
  foldSmallShares,
  OTHER_KEY,
  sharePercent,
  splitSubcategories,
  transactionsOfShare,
  UNCATEGORIZED_KEY,
  type CategoryBreakdown,
  type CategoryShare,
} from "@/project-library/dataTransfer/categoryReport";
import type {
  Account,
  Category,
  CategoryKind,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";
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
 * - 右上角可切「主分類／子分類」：子分類檢視把各主分類拆成子分類＋未細分攤在同一層（不再下鑽）。
 * - 有傳 detail 時，點不能再下鑽的那一塊（沒有子分類的主分類、下鑽後的子分類、拆子分類檢視的每一項）
 *   從底部彈出該分類的交易明細（歸類規則 transactionsOfShare，跟圓餅同一套），可點修改、左滑刪除。
 * 換 kind 或換資料範圍想回第一層時，由呼叫端換 key 重置下鑽狀態。
 */
/** 分類明細彈窗要用的資料：transactions 跟算 breakdown 的是同一份 */
export interface CategoryDetailSource {
  transactions: readonly Transaction[];
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  /** 傳空的 Map 就不在每一列顯示專案名稱（專案頁本身） */
  projectsById: ReadonlyMap<ID, Project>;
}

export function CategoryDrillPie({
  breakdown,
  categories,
  kind,
  currency,
  emptyText,
  chartClassName = "h-56",
  detail,
}: {
  breakdown: CategoryBreakdown | undefined;
  /** 用來查各扇區的分類色 */
  categories: readonly Category[];
  kind: CategoryKind;
  currency: string;
  /** 沒有金額時顯示的文字 */
  emptyText: string;
  chartClassName?: string;
  /** 點開分類明細用；不傳就不能點開明細 */
  detail?: CategoryDetailSource;
}) {
  const [drillKey, setDrillKey] = useState<string>();
  // 關閉時只收 detailOpen，detailKey 留著讓收合動畫期間內容不消失
  const [detailKey, setDetailKey] = useState<string>();
  const [detailOpen, setDetailOpen] = useState(false);
  const [splitMode, setSplitMode] = useState(false);

  // 有任何主分類記過子分類才需要切換；沒有時兩種檢視一樣
  const canSplit = !!breakdown?.slices.some((s) => s.children.length > 0);
  const split = splitMode && canSplit;
  // 資料變動後若該主分類沒有子分類資料，自動回到第一層
  const parent = split
    ? undefined
    : breakdown?.slices.find((s) => s.key === drillKey && s.children.length > 0);
  const levelShares = parent
    ? parent.children
    : split
      ? splitSubcategories(breakdown?.slices ?? [])
      : (breakdown?.slices ?? []);
  const levelTotal = parent ? parent.amount : (breakdown?.total ?? 0);
  const pieShares = foldSmallShares(levelShares, CHART_SERIES_COUNT);
  const folded = pieShares.length < levelShares.length;
  const centerLabel = parent ? parent.name : `${KIND_LABEL[kind]}合計`;
  // 資料變動後那一塊不見了（例如交易改到別的分類），彈窗自動關閉
  const detailShare = detail
    ? levelShares.find((s) => s.key === detailKey && s.key !== OTHER_KEY)
    : undefined;

  const byId = new Map(categories.map((c) => [c.id, c]));
  /**
   * 主分類用分類色；子分類只有自己選過色才用（不沿用主分類色，同一主分類的子分類才分得出來）。
   * 拆子分類檢視裡主分類、子分類混在一起，一律只用自己選過的色。其餘（未分類、未細分）回 undefined，用圖表色
   */
  function ownColor(share: CategoryShare): string | undefined {
    const category = share.categoryId ? byId.get(share.categoryId) : undefined;
    if (!category) return undefined;
    return parent || split ? category.color : categoryColor(category);
  }

  const canDrill = (share: CategoryShare) => !parent && !split && share.children.length > 0;
  const canOpen = (share: CategoryShare) =>
    canDrill(share) || (!!detail && share.key !== OTHER_KEY);

  function open(share: CategoryShare) {
    if (canDrill(share)) {
      setDrillKey(share.key);
    } else if (canOpen(share)) {
      setDetailKey(share.key);
      setDetailOpen(true);
    }
  }

  function onSliceClick(event: ECElementEvent) {
    const key = (event.data as { key?: string } | undefined)?.key;
    const share = levelShares.find((s) => s.key === key);
    if (share) open(share);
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
    <MoneyFlowProvider flow={kindFlow(kind)}>
      <div className="space-y-3 rounded-xl border bg-card p-3">
      {(parent || canSplit) && (
        <div className="flex min-h-7 items-center justify-between gap-2">
          {parent ? (
            <button
              type="button"
              onClick={() => setDrillKey(undefined)}
              className="flex touch-manipulation items-center gap-0.5 text-sm text-primary"
            >
              <ChevronLeft className="size-4" aria-hidden />
              全部{KIND_LABEL[kind]}分類
            </button>
          ) : (
            <span />
          )}
          {canSplit && (
            <SplitToggle
              value={split}
              onChange={(next) => {
                setSplitMode(next);
                setDrillKey(undefined);
              }}
            />
          )}
        </div>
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
            canOpen={canOpen}
            canDrill={canDrill}
            onOpen={open}
          />
        </>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
      )}

      {detail && detailShare && (
        <CategoryDetailSheet
          open={detailOpen}
          onOpenChange={setDetailOpen}
          share={detailShare}
          title={parent ? `${parent.name}・${detailShare.name}` : detailShare.name}
          kind={kind}
          currency={currency}
          source={detail}
        />
      )}
      </div>
    </MoneyFlowProvider>
  );
}

/** 分類明細彈窗：上方筆數與合計，下方依日期列出該分類的交易 */
function CategoryDetailSheet({
  open,
  onOpenChange,
  share,
  title,
  kind,
  currency,
  source,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  share: CategoryShare;
  title: string;
  kind: CategoryKind;
  currency: string;
  source: CategoryDetailSource;
}) {
  const transactions = transactionsOfShare(
    source.transactions,
    [...source.categoriesById.values()],
    kind,
    share.key,
  );
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={`${title}的${KIND_LABEL[kind]}明細`}
      size="full"
    >
      <BottomSheetBody className="space-y-3">
        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
          <CategoryIcon
            name={share.key === UNCATEGORIZED_KEY ? undefined : share.icon}
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="flex-1 text-muted-foreground">
            {KIND_LABEL[kind]}・{transactions.length} 筆
          </span>
          <Money amount={share.amount} currency={currency} className="font-semibold" />
        </div>
        <DayGroupedTransactionList
          transactions={transactions}
          accountsById={source.accountsById}
          categoriesById={source.categoriesById}
          projectsById={source.projectsById}
        />
      </BottomSheetBody>
    </BottomSheet>
  );
}

/** 「主分類／子分類」切換，樣式跟報表頁支出／收入切換一致 */
function SplitToggle({ value, onChange }: { value: boolean; onChange: (split: boolean) => void }) {
  return (
    <div role="group" aria-label="分析層級" className="inline-flex rounded-lg bg-muted p-0.5">
      {([false, true] as const).map((option) => (
        <button
          key={String(option)}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn(
            "h-7 touch-manipulation rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            value === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
          )}
        >
          {option ? "拆子分類" : "主分類"}
        </button>
      ))}
    </div>
  );
}

function colorOf(theme: ChartTheme, share: CategoryShare, index: number): string {
  return share.key === OTHER_KEY ? theme.other : seriesColor(theme, index);
}

/** 圖下方的列表：兼當圖例與數值表，每列顯示色點、名稱、占比、金額；可點的列點進子分類或明細 */
function ShareList({
  shares,
  colorFor,
  total,
  coloredCount,
  currency,
  canOpen,
  canDrill,
  onOpen,
}: {
  shares: CategoryShare[];
  colorFor: (share: CategoryShare) => string | undefined;
  total: number;
  coloredCount: number;
  currency: string;
  canOpen: (share: CategoryShare) => boolean;
  canDrill: (share: CategoryShare) => boolean;
  onOpen: (share: CategoryShare) => void;
}) {
  return (
    <ul className="divide-y">
      {shares.map((share, i) => {
        const openable = canOpen(share);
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
              className={cn("size-4 shrink-0 text-muted-foreground", !openable && "invisible")}
              aria-hidden
            />
          </>
        );
        return (
          <li key={share.key}>
            {openable ? (
              <button
                type="button"
                onClick={() => onOpen(share)}
                aria-label={`${share.name}，${canDrill(share) ? "展開子分類" : "查看明細"}`}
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
