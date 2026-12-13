"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useAmountFormatter, useHideAmounts } from "@/project-library/contexts/HideAmountsProvider";
import { useChartTheme, type ChartTheme } from "./chartTheme";
import { echarts, type ECElementEvent, type ECharts, type EChartsCoreOption } from "./echarts";

/**
 * 共用圖表容器（R02 起；R03、R04、R08 共用）。負責：
 * - init／dispose：掛載時建立 ECharts 實例，卸載時釋放（canvas 與事件）。
 * - resize：用 ResizeObserver 跟著容器大小重畫（旋轉手機、側邊欄開合都會觸發）。
 * - 配色：option 由 buildOption(ctx) 產生，ctx.theme 的顏色取自 tokens.css 的 CSS 變數，
 *   深色模式、強調色切換時自動重建 option；文字、tooltip 底色也預先套好。
 * - 隱藏金額（S03）：ctx.amountLabel 就是 useAmountFormatter()，隱藏時回傳 `$***`；
 *   tooltip、資料標籤、軸刻度的 formatter 一律用它（或在 ctx.hidden 時回傳 `***`）。
 *   預設的 tooltip.valueFormatter 已經用 amountLabel，數值型的系列不另外寫 formatter 也不會露出金額。
 *
 * 用法：
 *   <Chart
 *     ariaLabel="支出分類占比"
 *     className="h-64"
 *     buildOption={({ theme, amountLabel }) => ({ series: [...] })}
 *     onEvents={{ click: (e) => ... }}
 *   />
 * 圖表本身對螢幕閱讀器只是一張圖（role="img" + ariaLabel），數值請另外用列表或表格呈現。
 * 新圖表類型要先在 ./echarts.ts 註冊。
 */
export interface ChartContext {
  theme: ChartTheme;
  /** 金額（主幣別或指定幣別的整數最小單位）→ 顯示字串，隱藏金額時是 `$***` */
  amountLabel: (amount: number, currency?: string) => string;
  /** 隱藏金額是否開啟：軸刻度等非金額格式的數字也要遮蔽時用 */
  hidden: boolean;
}

export type ChartEventName = "click" | "mouseover" | "mouseout" | "selectchanged";

export interface ChartProps {
  /**
   * 產生 ECharts option。依賴（資料、狀態）改變時請給新的函式（React Compiler 會依閉包自動處理），
   * 換主題或切換隱藏金額時 Chart 會自己重呼叫。
   */
  buildOption: (ctx: ChartContext) => EChartsCoreOption;
  /** 給螢幕閱讀器的圖表說明 */
  ariaLabel: string;
  /** 高度要由這裡給（例如 h-64），ECharts 需要容器有尺寸 */
  className?: string;
  /** 高度要跟資料筆數變動時用（例如 R04 橫條圖每列固定高度）；固定高度用 className 即可 */
  style?: CSSProperties;
  onEvents?: Partial<Record<ChartEventName, (event: ECElementEvent) => void>>;
  /** true：每次整份取代 option（系列或元件數量會變時用）；預設合併，更新有過場動畫 */
  notMerge?: boolean;
  /** 預設 tooltip 金額用的幣別 */
  currency?: string;
}

const EVENT_NAMES: ChartEventName[] = ["click", "mouseover", "mouseout", "selectchanged"];

export function Chart({
  buildOption,
  ariaLabel,
  className,
  style,
  onEvents,
  notMerge,
  currency = appConfig.defaultCurrency,
}: ChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const handlersRef = useRef(onEvents);
  const theme = useChartTheme();
  const { hidden } = useHideAmounts();
  const amountLabel = useAmountFormatter();

  useLayoutEffect(() => {
    handlersRef.current = onEvents;
  });

  // init／resize／dispose：只在掛載時做一次
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = chart;
    // 事件一律轉給最新的 onEvents，不必在 handler 改變時重新綁定
    for (const name of EVENT_NAMES) {
      chart.on(name, (...args: unknown[]) => {
        handlersRef.current?.[name]?.(args[0] as ECElementEvent);
      });
    }
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  const option = useMemo(() => {
    const custom = buildOption({ theme, amountLabel, hidden });
    const customTooltip = (custom.tooltip ?? {}) as Record<string, unknown>;
    return {
      backgroundColor: "transparent",
      color: theme.series,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      animationDuration: 300,
      ...custom,
      tooltip: {
        // 手機沒有 hover：點一下顯示、點別處收起；confine 避免在 390 寬的螢幕上跑出畫面
        triggerOn: "mousemove|click",
        confine: true,
        backgroundColor: theme.popover,
        borderColor: theme.border,
        textStyle: { color: theme.popoverText, fontFamily: theme.fontFamily },
        valueFormatter: (value: unknown) =>
          typeof value === "number" ? amountLabel(value, currency) : String(value ?? ""),
        ...customTooltip,
      },
    } satisfies EChartsCoreOption;
  }, [buildOption, theme, amountLabel, hidden, currency]);

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge });
  }, [option, notMerge]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      className={cn("w-full", className)}
      style={style}
    />
  );
}
