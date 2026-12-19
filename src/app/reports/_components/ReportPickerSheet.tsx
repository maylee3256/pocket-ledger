"use client";

import { ChartColumn, ChartNoAxesCombined, Plus } from "lucide-react";
import { useState } from "react";
import { BottomSheet, BottomSheetBody } from "@/components/BottomSheet/BottomSheet";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import type { ReportType } from "@/project-library/dataTransfer/customReport";
import { SegmentedToggle } from "./SegmentedToggle";

export interface ReportEntry {
  id: string;
  name: string;
  type: ReportType;
}

/** 「選擇報表」：統計／比較兩個分頁的格狀清單，右上角＋新增目前分頁的報表；有刪掉的預設報表時可以恢復 */
export function ReportPickerSheet({
  open,
  onOpenChange,
  entries,
  selectedId,
  onSelect,
  onCreate,
  missingDefaults,
  onRestoreDefaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: readonly ReportEntry[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  onCreate: (type: ReportType) => void;
  /** 被刪掉的預設報表數 */
  missingDefaults: number;
  onRestoreDefaults: () => void;
}) {
  const [tab, setTab] = useState<ReportType>(
    entries.find((e) => e.id === selectedId)?.type ?? "stat",
  );
  const count = (type: ReportType) => entries.filter((e) => e.type === type).length;
  const Icon = tab === "stat" ? ChartColumn : ChartNoAxesCombined;

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title="選擇報表"
      size="full"
      headerActions={
        <Button variant="ghost" size="icon" aria-label="新增報表" onClick={() => onCreate(tab)}>
          <Plus />
        </Button>
      }
    >
      <BottomSheetBody className="space-y-3">
        <div className="flex justify-center">
          <SegmentedToggle
            label="報表種類"
            options={[
              { value: "stat", label: `統計 (${count("stat")})` },
              { value: "compare", label: `比較 (${count("compare")})` },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
        <ul className="grid grid-cols-3 gap-2">
          {entries
            .filter((e) => e.type === tab)
            .map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  aria-pressed={entry.id === selectedId}
                  onClick={() => {
                    onSelect(entry.id);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-xl border bg-card p-2 text-center text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    entry.id === selectedId && "border-2 border-primary",
                  )}
                >
                  <span className="flex size-11 items-center justify-center rounded-full bg-muted">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="line-clamp-2 break-all">{entry.name}</span>
                </button>
              </li>
            ))}
        </ul>
        {missingDefaults > 0 && (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              onClick={() => {
                onRestoreDefaults();
                onOpenChange(false);
              }}
            >
              恢復預設報表（{missingDefaults}）
            </Button>
          </div>
        )}
      </BottomSheetBody>
    </BottomSheet>
  );
}
