"use client";

import { useState } from "react";
import {
  AccountFilterSheet,
  CategoryFilterSheet,
  ProjectFilterSheet,
  TagFilterSheet,
} from "@/components/Filter/SearchFilterSheets";
import { cn } from "@/libs/shared-library/utils";
import {
  EMPTY_FILTER,
  hasReportFilter,
  type FilterField,
  type ReportFilter,
} from "@/project-library/dataTransfer/customReport";
import type { ID } from "@/project-library/interface/ledger";
import { SegmentedToggle } from "./SegmentedToggle";
import type { ReportData } from "./useReportData";

const FIELDS: readonly { key: FilterField; label: string }[] = [
  { key: "accountIds", label: "帳戶" },
  { key: "categoryIds", label: "分類" },
  { key: "tagIds", label: "標籤" },
  { key: "projectIds", label: "專案" },
];

const MODE_OPTIONS = [
  { value: "include", label: "只看選到的" },
  { value: "exclude", label: "排除選到的" },
] as const;

/**
 * 帳戶、分類、標籤、專案篩選。每一欄可選「納入」（只看選到的）或「排除」（選到的不算）；
 * 同一欄多選是「任一」，不同欄之間要同時符合。
 */
export function ReportFilterBar({
  filter,
  data,
  onChange,
}: {
  filter: ReportFilter;
  data: ReportData | undefined;
  onChange: (filter: ReportFilter) => void;
}) {
  const [open, setOpen] = useState<FilterField>();
  const isExcluded = (key: FilterField) => filter.excluded.includes(key);

  const sheet = (key: FilterField) => ({
    open: open === key,
    onOpenChange: (next: boolean) => setOpen(next ? key : undefined),
    selected: filter[key],
    onChange: (change: (current: readonly ID[]) => ID[]) =>
      onChange({ ...filter, [key]: change(filter[key]) }),
    header: (
      <div className="flex justify-center">
        <SegmentedToggle
          label="篩選方式"
          options={MODE_OPTIONS}
          value={isExcluded(key) ? "exclude" : "include"}
          onChange={(mode) =>
            onChange({
              ...filter,
              excluded:
                mode === "exclude"
                  ? [...filter.excluded.filter((k) => k !== key), key]
                  : filter.excluded.filter((k) => k !== key),
            })
          }
        />
      </div>
    ),
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="篩選">
      {FIELDS.map(({ key, label }) => {
        const count = filter[key].length;
        const exclude = count > 0 && isExcluded(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => setOpen(key)}
            className={cn(
              "h-8 rounded-full border px-3 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              count > 0 && "border-primary bg-primary/10 text-primary",
              exclude && "border-destructive bg-destructive/10 text-destructive",
            )}
          >
            {exclude ? `排除${label}` : label}
            {count > 0 && ` ${count}`}
          </button>
        );
      })}
      {hasReportFilter(filter) && (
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
      <ProjectFilterSheet {...sheet("projectIds")} projects={data?.projects ?? []} />
    </div>
  );
}
