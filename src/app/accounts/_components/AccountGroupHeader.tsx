"use client";

import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import type { AccountsSubtotal } from "@/project-library/dataTransfer/netWorth";

/**
 * 帳戶群組（A02）的標題列：點整列收合／展開，右側顯示小計；有兩組以上時可上移／下移整組。
 * 小計規則見 dataTransfer/netWorth.ts 的 accountsSubtotal：主幣別一個數字（T13：有匯率的外幣已換算併入，
 * 前面標「≈」），外幣仍各列一行自身幣別的金額；缺匯率的外幣只列自身幣別、標「未計入」。
 */
export function AccountGroupHeader({
  name,
  count,
  subtotal,
  collapsed,
  controlsId,
  onToggle,
  onMoveUp,
  onMoveDown,
  moving,
}: {
  name: string;
  count: number;
  subtotal: AccountsSubtotal;
  collapsed: boolean;
  /** 收合的帳戶清單 id（aria-controls） */
  controlsId: string;
  onToggle: () => void;
  /** 沒給代表只有一組，不顯示移動按鈕；給 null 代表已在頂端／底端 */
  onMoveUp?: (() => void) | null;
  onMoveDown?: (() => void) | null;
  moving?: boolean;
}) {
  const { primary, foreign, includesConverted } = subtotal;
  const showMove = onMoveUp !== undefined || onMoveDown !== undefined;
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
          {foreign.map((t) => (
            // 幣號已含在格式裡（例如 US$）；有匯率的已換算併入上方主幣別小計
            <span key={t.currency} className="text-xs">
              <Money amount={t.total} currency={t.currency} tone="signed" />
              {t.convertedTotal === undefined && (
                <span className="text-muted-foreground">（缺匯率・未計入）</span>
              )}
            </span>
          ))}
          {!primary && foreign.length === 0 && (
            <Money amount={0} className="text-sm font-semibold" />
          )}
        </span>
      </button>
      {showMove && (
        <div className="flex shrink-0 flex-col">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`群組上移 ${name}`}
            disabled={!onMoveUp || moving}
            onClick={onMoveUp ?? undefined}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`群組下移 ${name}`}
            disabled={!onMoveDown || moving}
            onClick={onMoveDown ?? undefined}
          >
            <ArrowDown />
          </Button>
        </div>
      )}
    </div>
  );
}
