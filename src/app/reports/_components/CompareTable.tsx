"use client";

import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  periodShortLabel,
  type CategoryStat,
  type PeriodStats,
} from "@/project-library/dataTransfer/customReport";

const CELL = "px-2 py-1.5 text-right whitespace-nowrap";
/** 第一欄固定在左邊，橫向捲動時分類名稱不會跑掉 */
const STICKY = "sticky left-0 z-10 bg-card";

/**
 * 比較報表的表格：列是分類（點開看子分類），欄是各期，最後兩欄是合計與平均；
 * 最下面一列是各期總額。期數多時整張表左右捲動。
 */
export function CompareTable({
  stats,
  unitLabel,
  excluded,
  onToggleIncluded,
}: {
  stats: PeriodStats;
  unitLabel: string;
  excluded: ReadonlySet<string>;
  onToggleIncluded: (key: string) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-xs tabular-nums">
        <thead className="text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className={cn(STICKY, "px-2 py-1.5 text-left font-normal")}>
              分類
            </th>
            {stats.periods.map((p, i) => (
              <th key={p} scope="col" className={cn(CELL, "font-normal")}>
                {periodShortLabel(p, i)}
              </th>
            ))}
            <th scope="col" className={cn(CELL, "border-l font-medium text-foreground")}>
              合計
            </th>
            <th scope="col" className={cn(CELL, "font-medium text-foreground")}>
              {unitLabel}平均
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {stats.rows.map((row) => {
            const open = expanded.has(row.key);
            return (
              <Fragment key={row.key}>
                <StatRow
                  row={row}
                  expandable={row.children.length > 0}
                  open={open}
                  onToggle={() => toggle(row.key)}
                  included={!excluded.has(row.key)}
                  onToggleIncluded={() => onToggleIncluded(row.key)}
                />
                {open &&
                  row.children.map((child) => (
                    <StatRow
                      key={child.key}
                      row={child}
                      child
                      included={!excluded.has(row.key) && !excluded.has(child.key)}
                      onToggleIncluded={() => onToggleIncluded(child.key)}
                    />
                  ))}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 font-semibold">
          <tr>
            <th scope="row" className={cn(STICKY, "px-2 py-1.5 text-left")}>
              合計
            </th>
            {stats.totals.map((v, i) => (
              <td key={stats.periods[i]} className={CELL}>
                <Amount value={v} />
              </td>
            ))}
            <td className={cn(CELL, "border-l")}>
              <Amount value={stats.total} />
            </td>
            <td className={CELL}>
              <Amount value={stats.average} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function StatRow({
  row,
  child = false,
  expandable = false,
  open = false,
  onToggle,
  included = true,
  onToggleIncluded,
}: {
  row: CategoryStat;
  child?: boolean;
  expandable?: boolean;
  open?: boolean;
  onToggle?: () => void;
  included?: boolean;
  onToggleIncluded?: () => void;
}) {
  const name = (
    <>
      {!child && (
        <CategoryIcon name={row.icon} className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="max-w-24 truncate">{row.name}</span>
    </>
  );
  return (
    <tr className={cn(child && "bg-muted/40 text-muted-foreground", !included && "opacity-50")}>
      <th
        scope="row"
        className={cn(STICKY, "px-2 py-1.5 text-left font-normal", child && "bg-muted pl-6")}
      >
        <div className="flex items-center gap-1.5">
          {onToggleIncluded && (
            <input
              type="checkbox"
              checked={included}
              onChange={onToggleIncluded}
              aria-label={`${row.name}納入合計與平均`}
              className="size-3.5 shrink-0 accent-primary"
            />
          )}
          {expandable ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={onToggle}
              className="flex items-center gap-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {name}
              <ChevronRight
                aria-hidden
                className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
              />
            </button>
          ) : (
            <span className="flex items-center gap-1">{name}</span>
          )}
        </div>
      </th>
      {row.values.map((v, i) => (
        <td key={i} className={CELL}>
          {v === 0 ? <span className="text-muted-foreground">–</span> : <Amount value={v} />}
        </td>
      ))}
      <td className={cn(CELL, "border-l font-medium")}>
        <Amount value={row.total} />
      </td>
      <td className={CELL}>
        <Amount value={row.average} />
      </td>
    </tr>
  );
}

function Amount({ value }: { value: number }) {
  return <Money amount={value} currency={appConfig.defaultCurrency} />;
}
