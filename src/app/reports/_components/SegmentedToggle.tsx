"use client";

import { cn } from "@/libs/shared-library/utils";

/** 報表區塊標題右邊的小切換鈕（6／12 個月、支出／收入），外觀跟 R02 的支出／收入切換一致 */
export function SegmentedToggle<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  /** 給螢幕閱讀器的群組名稱 */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-7 touch-manipulation rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            value === o.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
