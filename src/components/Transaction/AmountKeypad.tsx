"use client";

import type { ReactNode } from "react";
import { Check, Delete, Divide, Equal, Minus, Plus, X } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";
import type { AmountInputKey, AmountOperatorKey } from "@/project-library/dataTransfer/amountInput";

/** 鍵盤送出的按鍵：會改變輸入字串的鍵 + 確認 */
export type KeypadKey = AmountInputKey | "confirm";

/**
 * 一顆按鍵的設定。鍵盤只照 layout 排版並回報按了哪個 key，不懂金額規則。
 */
export interface KeypadCell<K extends string = KeypadKey> {
  key: K;
  label: ReactNode;
  /** 圖示按鍵一定要給，螢幕閱讀器才念得出來 */
  ariaLabel?: string;
  colSpan?: number;
  rowSpan?: number;
  tone?: "digit" | "operator" | "action" | "primary";
}

const DIGIT = (d: AmountInputKey): KeypadCell => ({ key: d, label: d });
const OPERATOR = (key: AmountOperatorKey, label: ReactNode, ariaLabel: string): KeypadCell => ({
  key,
  label,
  ariaLabel,
  tone: "operator",
});

/**
 * T02 計算機排列：3 欄數字 + 一欄運算子 + 右側刪除與確認（確認佔 3 列，好按）。
 * pendingExpression（輸入裡有運算子）時確認鍵顯示「＝」：第一下先算出金額給使用者看，再按一次才存檔。
 */
export function calculatorKeypadLayout(pendingExpression: boolean): {
  columns: number;
  cells: KeypadCell[];
} {
  return {
    columns: 5,
    cells: [
      DIGIT("7"),
      DIGIT("8"),
      DIGIT("9"),
      OPERATOR("/", <Divide className="size-5" />, "除"),
      { key: "backspace", label: <Delete className="size-6" />, ariaLabel: "刪除", tone: "action" },
      DIGIT("4"),
      DIGIT("5"),
      DIGIT("6"),
      OPERATOR("*", <X className="size-5" />, "乘"),
      pendingExpression
        ? {
            key: "confirm",
            label: <Equal className="size-7" />,
            ariaLabel: "計算",
            rowSpan: 3,
            tone: "primary",
          }
        : {
            key: "confirm",
            label: <Check className="size-7" />,
            ariaLabel: "確認",
            rowSpan: 3,
            tone: "primary",
          },
      DIGIT("1"),
      DIGIT("2"),
      DIGIT("3"),
      OPERATOR("-", <Minus className="size-5" />, "減"),
      { ...DIGIT("0"), colSpan: 2 },
      { key: ".", label: ".", ariaLabel: "小數點" },
      OPERATOR("+", <Plus className="size-5" />, "加"),
    ],
  };
}

export function AmountKeypad<K extends string = KeypadKey>({
  layout,
  onKey,
  disabledKeys,
  className,
}: {
  layout: { columns: number; cells: KeypadCell<K>[] };
  onKey: (key: K) => void;
  /** 例如沒有小數的幣別停用小數點、存檔中停用確認 */
  disabledKeys?: ReadonlySet<K>;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="金額鍵盤"
      className={cn("grid gap-1.5", className)}
      style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }}
    >
      {layout.cells.map((cell) => {
        const disabled = disabledKeys?.has(cell.key) ?? false;
        return (
          <button
            key={cell.key}
            type="button"
            aria-label={cell.ariaLabel}
            disabled={disabled}
            // 不搶走焦點：避免按鍵盤時讓其他欄位失焦或捲動
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onKey(cell.key)}
            style={{
              gridColumn: cell.colSpan ? `span ${cell.colSpan}` : undefined,
              gridRow: cell.rowSpan ? `span ${cell.rowSpan}` : undefined,
            }}
            className={cn(
              // touch-manipulation 取消雙擊縮放的延遲，連續按鍵才跟得上
              "flex h-12 touch-manipulation items-center justify-center rounded-lg text-xl font-medium tabular-nums transition-colors outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-30",
              cell.rowSpan && "h-auto",
              cell.tone === "primary"
                ? "bg-primary text-primary-foreground active:bg-primary/80"
                : cell.tone === "operator"
                  ? "bg-primary/10 text-primary active:bg-primary/20"
                  : cell.tone === "action"
                    ? "bg-muted text-muted-foreground active:bg-accent"
                    : "bg-muted text-foreground active:bg-accent",
            )}
          >
            {cell.label}
          </button>
        );
      })}
    </div>
  );
}
