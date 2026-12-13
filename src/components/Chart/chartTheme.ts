"use client";

import { useSyncExternalStore } from "react";

/**
 * 圖表用的顏色，全部取自 tokens.css 的 CSS 變數，深色模式、強調色切換時自動更新。
 * ECharts 畫在 canvas 上、讀不到 CSS 變數，而且它自己的顏色運算（hover 變亮等）
 * 不認得 oklch()，所以這裡先把變數解析成 rgba() 字串再交給它。
 */
export interface ChartTheme {
  /** 分類色，依序指派、不循環（--chart-1 … --chart-8） */
  series: string[];
  /** 「其他」用的中性灰 */
  other: string;
  text: string;
  mutedText: string;
  border: string;
  /** 圖表所在的卡片底色：扇區間隔、外框用它，看起來像留白 */
  surface: string;
  popover: string;
  popoverText: string;
  primary: string;
  /** 收入、支出的語意色（--income、--expense） */
  income: string;
  expense: string;
  fontFamily: string;
}

export const CHART_SERIES_COUNT = 8;

// 伺服器（靜態輸出）與第一次 render 用的值：跟淺色 tokens 一致，hydrate 後換成實際值
const FALLBACK: ChartTheme = {
  series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  other: "#a3a3a3",
  text: "#0a0a0a",
  mutedText: "#737373",
  border: "#e5e5e5",
  surface: "#ffffff",
  popover: "#ffffff",
  popoverText: "#0a0a0a",
  primary: "#0f766e",
  income: "#0f766e",
  expense: "#e7000b",
  fontFamily: "sans-serif",
};

let probe: CanvasRenderingContext2D | null | undefined;

/** 任何 CSS 顏色（含 oklch）→ rgba()；瀏覽器解析不了就原樣回傳 */
function toRgba(color: string): string {
  if (!color) return color;
  if (probe === undefined) {
    probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  }
  if (!probe) return color;
  probe.clearRect(0, 0, 1, 1);
  // 先放哨兵色：不支援的顏色字串會被忽略，結果就會是哨兵
  probe.fillStyle = "#010203";
  probe.fillStyle = color;
  if (probe.fillStyle === "#010203") return color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 100) / 100})`;
}

function readTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) =>
    toRgba(style.getPropertyValue(name).trim() || fallback);
  return {
    series: FALLBACK.series.map((c, i) => v(`--chart-${i + 1}`, c)),
    other: v("--chart-other", FALLBACK.other),
    text: v("--foreground", FALLBACK.text),
    mutedText: v("--muted-foreground", FALLBACK.mutedText),
    border: v("--border", FALLBACK.border),
    surface: v("--card", FALLBACK.surface),
    popover: v("--popover", FALLBACK.popover),
    popoverText: v("--popover-foreground", FALLBACK.popoverText),
    primary: v("--primary", FALLBACK.primary),
    income: v("--income", FALLBACK.income),
    expense: v("--expense", FALLBACK.expense),
    fontFamily: getComputedStyle(document.body).fontFamily || FALLBACK.fontFamily,
  };
}

// <html> 的 class（.dark）一變就重讀；快照要快取，useSyncExternalStore 才不會無限重畫
let cached: ChartTheme | null = null;
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(() => {
      cached = null;
      listeners.forEach((l) => l());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
      cached = null;
    }
  };
}

function getSnapshot(): ChartTheme {
  cached ??= readTheme();
  return cached;
}

const getServerSnapshot = () => FALLBACK;

/** 目前的圖表配色；明暗模式或強調色改變時元件會重畫 */
export function useChartTheme(): ChartTheme {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** 第 index 個分類的顏色；超過色票數量一律用「其他」灰，不循環重用 */
export function seriesColor(theme: ChartTheme, index: number): string {
  return theme.series[index] ?? theme.other;
}
