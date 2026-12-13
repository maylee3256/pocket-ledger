import type { ReactNode } from "react";
import { cn } from "@/libs/shared-library/utils";

/**
 * 統計列：名稱、金額，下方一條進度條。長度是 value 佔 max 的比例。
 * 金額由呼叫端用 <Money> 傳進 children；進度條只是輔助，所以對螢幕閱讀器隱藏。
 */
export function AmountBar({
  label,
  value,
  max,
  barClassName,
  children,
}: {
  label: string;
  value: number;
  max: number;
  barClassName: string;
  children: ReactNode;
}) {
  const percent = max > 0 ? Math.min(Math.max(value / max, 0), 1) * 100 : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="min-w-0 truncate text-sm font-semibold">{children}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          // 金額很小但不是 0 時仍看得到一小段
          className={cn("h-full rounded-full", percent > 0 && "min-w-2", barClassName)}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
