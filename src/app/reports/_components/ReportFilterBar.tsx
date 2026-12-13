"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetFooter,
} from "@/components/BottomSheet/BottomSheet";
import {
  AccountFilterSheet,
  CategoryFilterSheet,
  TagFilterSheet,
} from "@/components/Filter/SearchFilterSheets";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { EMPTY_FILTER, type ReportFilter } from "@/project-library/dataTransfer/customReport";
import { toggleId } from "@/project-library/dataTransfer/transactionSearch";
import type { ID } from "@/project-library/interface/ledger";
import type { ReportData } from "./useReportData";

const FIELDS = [
  { key: "accountIds", label: "帳戶" },
  { key: "categoryIds", label: "分類" },
  { key: "tagIds", label: "標籤" },
  { key: "projectIds", label: "專案" },
] as const;

/** 帳戶、分類、標籤、專案篩選；同一欄多選是「任一」，不同欄之間要同時符合 */
export function ReportFilterBar({
  filter,
  data,
  onChange,
}: {
  filter: ReportFilter;
  data: ReportData | undefined;
  onChange: (filter: ReportFilter) => void;
}) {
  const [open, setOpen] = useState<keyof ReportFilter>();
  const sheet = (key: keyof ReportFilter) => ({
    open: open === key,
    onOpenChange: (next: boolean) => setOpen(next ? key : undefined),
    selected: filter[key],
    onChange: (change: (current: readonly ID[]) => ID[]) =>
      onChange({ ...filter, [key]: change(filter[key]) }),
  });
  const active = FIELDS.some(({ key }) => filter[key].length > 0);
  const project = sheet("projectIds");

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="篩選">
      {FIELDS.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => setOpen(key)}
          className={cn(
            "h-8 rounded-full border px-3 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            filter[key].length > 0 && "border-primary bg-primary/10 text-primary",
          )}
        >
          {label}
          {filter[key].length > 0 && ` ${filter[key].length}`}
        </button>
      ))}
      {active && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_FILTER)}
          className="h-8 px-2 text-xs text-muted-foreground underline underline-offset-2"
        >
          清除
        </button>
      )}

      <AccountFilterSheet {...sheet("accountIds")} accounts={data?.accounts ?? []} />
      <CategoryFilterSheet {...sheet("categoryIds")} categories={data?.categories ?? []} />
      <TagFilterSheet {...sheet("tagIds")} tags={data?.tags ?? []} />
      <BottomSheet open={project.open} onOpenChange={project.onOpenChange} title="專案">
        <BottomSheetBody>
          {data?.projects.length ? (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {data.projects.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={filter.projectIds.includes(p.id)}
                    onClick={() => project.onChange((ids) => toggleId(ids, p.id))}
                    className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <Check
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0 text-primary",
                        !filter.projectIds.includes(p.id) && "opacity-0",
                      )}
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">還沒有專案</p>
          )}
        </BottomSheetBody>
        <BottomSheetFooter>
          <Button size="lg" className="w-full" onClick={() => setOpen(undefined)}>
            完成
          </Button>
        </BottomSheetFooter>
      </BottomSheet>
    </div>
  );
}
