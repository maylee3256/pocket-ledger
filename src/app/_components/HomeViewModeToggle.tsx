"use client";

import { CalendarDays, List } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";
import type { HomeViewMode } from "./useHomeViewMode";

const OPTIONS: { value: HomeViewMode; label: string; Icon: typeof List }[] = [
  { value: "list", label: "列表", Icon: List },
  { value: "calendar", label: "日曆", Icon: CalendarDays },
];

/** 首頁「列表／日曆」切換（L03）；選擇由 useHomeViewMode 記在 localStorage */
export function HomeViewModeToggle({
  value,
  onChange,
}: {
  value: HomeViewMode;
  onChange: (mode: HomeViewMode) => void;
}) {
  return (
    <div role="group" aria-label="檢視方式" className="inline-flex rounded-lg bg-muted p-0.5">
      {OPTIONS.map(({ value: v, label, Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "flex h-7 touch-manipulation items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            value === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}
