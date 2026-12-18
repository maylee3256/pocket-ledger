"use client";

import type { HTMLAttributes } from "react";
import { ChevronDown, GripVertical } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import type { AccountsSubtotal } from "@/project-library/dataTransfer/netWorth";

/**
 * 帳戶群組（A02）的標題列：點整列收合／展開，右側顯示小計；有兩組以上時可按住右側把手拖曳整組排序（把手聚焦時上下鍵移動一格）。
 * 小計規則見 dataTransfer/netWorth.ts 的 accountsSubtotal：只顯示主幣別一個數字，外幣不另外逐一列出
 * （T13：有匯率的外幣已換算併入，前面標「≈」）；有外幣缺匯率時加一行「未計入」提示，不列金額。
 */
export function AccountGroupHeader({
  name,
  count,
  subtotal,
  collapsed,
  controlsId,
  onToggle,
  dragHandle,
  moving,
}: {
  name: string;
  count: number;
  subtotal: AccountsSubtotal;
  collapsed: boolean;
  /** 收合的帳戶清單 id（aria-controls） */
  controlsId: string;
  onToggle: () => void;
  /** 拖曳把手的事件（pointer、鍵盤）；沒給代表只有一組，不顯示把手 */
  dragHandle?: HTMLAttributes<HTMLButtonElement>;
  moving?: boolean;
}) {
  const { primary, foreign, includesConverted } = subtotal;
  const missingRate = foreign.some((t) => t.convertedTotal === undefined);
  return (
    <div className="flex items-center gap-1 bg-muted/60 pr-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-controls={controlsId}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-2 py-2 pr-2 pl-3 text-left outline-none focus-visible:bg-muted active:bg-muted"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            collapsed && "-rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block text-xs text-muted-foreground">{count} 個帳戶</span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          {primary && (
            <span className="text-sm font-semibold">
              {includesConverted && (
                <span className="font-normal text-muted-foreground" aria-label="約">
                  ≈{" "}
                </span>
              )}
              <Money amount={primary.total} currency={primary.currency} tone="signed" />
            </span>
          )}
          {missingRate && (
            <span className="text-xs text-muted-foreground">部分外幣缺匯率・未計入</span>
          )}
          {!primary && <Money amount={0} className="text-sm font-semibold" />}
        </span>
      </button>
      {dragHandle && (
        <button
          type="button"
          aria-label={`拖曳排序群組 ${name}（可用上下鍵移動）`}
          disabled={moving}
          {...dragHandle}
          className="flex size-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:opacity-50"
        >
          <GripVertical className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}
