"use client";

import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/libs/shared-library/utils";
import { useHideAmounts } from "@/project-library/contexts/HideAmountsProvider";
import {
  formatAmountForDisplay,
  formatCompactAmountForDisplay,
} from "@/project-library/dataTransfer/money";

/**
 * 畫面上所有金額都經過這個元件顯示（L01 起的約定）。
 * S03「隱藏金額」只改這裡：隱藏時輸出 `$***`（保留幣別符號；數字、正負號
 * 與 tone="signed" 的紅字都拿掉，因為正負本身也會洩漏資訊）。
 *
 * 正負號：所有金額都帶正負號（正數「+」、負數「-」，0 不帶）。
 * 支出這類「流出」的金額資料上存正數，用 flow="out"（tone="expense" 預設就是）讓它顯示成「-」；
 * 轉帳沒有方向，tone="transfer" 預設不帶正負號。
 *
 * 規則（新頁面、新元件都要遵守，`moneyUsage.test.ts` 會擋）：
 * - React 畫面上的金額一律用 <Money>，不要在 src/app、src/components 直接呼叫
 *   formatAmount／formatMinorAmount／Intl.NumberFormat。
 * - toast、aria-label、title 等純文字用 useAmountFormatter()
 *   （project-library/contexts/HideAmountsProvider），它會跟著隱藏狀態輸出 `$***`。
 * - 圖表（R02 起的 ECharts）：軸標籤、tooltip、資料標籤的 formatter 一律用
 *   useAmountFormatter() 回傳的函式，並把 hidden 放進 option 的依賴，切換時重畫。
 *   隱藏時圖形本身（長條高度、圓餅比例）可以保留，但軸刻度數字要一併遮蔽
 *   （例如 axisLabel.formatter 回傳 `***`）。
 * - 例外：正在輸入的金額（記帳表單數字鍵盤、帳戶表單的初始餘額欄位）不遮蔽，
 *   否則無法記帳；CSV 與備份匯出不是畫面顯示，也不遮蔽。
 */
export type MoneyTone =
  /** 不上色 */
  | "plain"
  /** 依正負上色：負數用 destructive（隱藏時不上色，避免洩漏正負） */
  | "signed"
  /** 支出／收入／轉帳的語意色 */
  | "expense"
  | "income"
  | "transfer";

export type MoneyFlow = "in" | "out" | "none";

export interface MoneyProps {
  /** 整數最小單位（見 dataTransfer/money.ts） */
  amount: number;
  currency?: string;
  tone?: MoneyTone;
  /**
   * 金額方向，決定正負號：
   * - in（預設）：照金額本身的正負
   * - out：流出（支出、負債），正數顯示「-」、負數顯示「+」；tone="expense" 預設是 out
   * - none：不帶正負號（轉帳）；tone="transfer" 預設是 none
   */
  flow?: MoneyFlow;
  /**
   * 窄格子用的縮寫（L03 月曆）：不帶幣別符號，1 萬起寫成「1.2萬」，規則見 money.ts 的 formatCompactAmount。
   * 縮寫看不出完整金額，外層請用 useAmountFormatter() 在 aria-label 補上完整金額。
   */
  compact?: boolean;
  className?: string;
}

const MoneyFlowContext = createContext<MoneyFlow>("in");

/**
 * 一整區金額都是同一個方向時（例如支出報表裡的各分類金額）用它設預設 flow，
 * 不必每個 <Money> 都傳。只影響沒指定 flow、tone 是 plain 的 <Money>；
 * tone="signed" 的增減、有明確 flow 的交易列不受影響。
 */
export function MoneyFlowProvider({ flow, children }: { flow: MoneyFlow; children?: ReactNode }) {
  return <MoneyFlowContext.Provider value={flow}>{children}</MoneyFlowContext.Provider>;
}

/** 收入「+」、支出「-」 */
export function kindFlow(kind: "income" | "expense"): MoneyFlow {
  return kind === "expense" ? "out" : "in";
}

const toneClass: Record<Exclude<MoneyTone, "signed">, string> = {
  plain: "",
  expense: "text-expense",
  income: "text-income",
  transfer: "text-muted-foreground",
};

export function Money({
  amount,
  currency = "TWD",
  tone = "plain",
  flow,
  compact,
  className,
}: MoneyProps) {
  const { hidden } = useHideAmounts();
  const contextFlow = useContext(MoneyFlowContext);
  const direction =
    flow ??
    (tone === "expense"
      ? "out"
      : tone === "transfer"
        ? "none"
        : tone === "plain"
          ? contextFlow
          : "in");
  const signed = direction === "out" ? -amount : amount;
  const sign = hidden || direction === "none" ? "" : signed > 0 ? "+" : signed < 0 ? "-" : "";
  // 正負號自己加，數字一律用絕對值（轉帳 none 時保留原本的負號）
  const value = direction === "none" ? amount : Math.abs(amount);
  const text = compact
    ? formatCompactAmountForDisplay(value, currency, hidden)
    : formatAmountForDisplay(value, currency, hidden);
  const color =
    tone === "signed" ? (!hidden && amount < 0 ? "text-destructive" : "") : toneClass[tone];
  return (
    <span
      className={cn("tabular-nums", color, className)}
      data-money
      data-money-hidden={hidden || undefined}
    >
      {sign}
      {text}
    </span>
  );
}
