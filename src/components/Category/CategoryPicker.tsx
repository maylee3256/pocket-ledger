"use client";

import { Fragment, useState } from "react";
import { Check } from "lucide-react";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { cn } from "@/libs/shared-library/utils";
import type { CategoryNode } from "@/project-library/dataTransfer/categories";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { toggleCategoryId, toggleId } from "@/project-library/dataTransfer/transactionSearch";
import type { Category, ID } from "@/project-library/interface/ledger";

/** 主分類格子一列幾個；子分類面板插在被選主分類那一列的下面，要用同一個數字算 */
const COLUMNS = 5;

const chipClass =
  "flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-full border bg-background px-3 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium";

/**
 * 單選分類（記帳、手續費、銷帳差額、批次改分類共用）：
 * 主分類是圖示格子。有子分類的主分類只是群組、不能直接選（categories.ts 的容器規則），
 * 點了會在那一列下方換行列出子分類，不會超出畫面；沒有子分類的主分類點了就選取。
 * 舊交易原本就記在有子分類的主分類上時，子分類面板會多列一個「（不細分）」顯示目前的值。
 */
export function CategoryPicker({
  tree,
  value,
  onChange,
  label,
  disabled,
}: {
  tree: readonly CategoryNode[];
  value: ID | "" | undefined;
  onChange: (id: ID) => void;
  label: string;
  disabled?: boolean;
}) {
  // 使用者點開、但還沒選子分類的主分類；沒有時展開目前值所在的主分類
  const [expandedId, setExpandedId] = useState<ID | null>(null);
  const valueIndex = tree.findIndex(
    (n) => n.category.id === value || n.children.some((c) => c.id === value),
  );
  const expandedIndex = expandedId ? tree.findIndex((n) => n.category.id === expandedId) : -1;
  const openIndex = expandedIndex >= 0 ? expandedIndex : valueIndex;
  const openNode = openIndex >= 0 ? tree[openIndex] : undefined;
  const panelAfter =
    openNode && openNode.children.length > 0
      ? Math.min(Math.floor(openIndex / COLUMNS) * COLUMNS + COLUMNS, tree.length) - 1
      : -1;

  function select(id: ID) {
    setExpandedId(null);
    onChange(id);
  }

  return (
    <div role="group" aria-label={label} className="grid grid-cols-5 gap-x-1 gap-y-2">
      {tree.map(({ category, children }, index) => (
        <Fragment key={category.id}>
          <button
            type="button"
            aria-pressed={valueIndex === index}
            aria-expanded={children.length > 0 ? openIndex === index : undefined}
            disabled={disabled}
            onClick={() => (children.length > 0 ? setExpandedId(category.id) : select(category.id))}
            className="group flex min-w-0 flex-col items-center gap-1 rounded-lg py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
          >
            <CategoryBadge
              color={categoryColor(category)}
              className="size-10 ring-offset-2 ring-offset-background group-aria-expanded:ring-2 group-aria-expanded:ring-foreground/30 group-aria-pressed:ring-2 group-aria-pressed:ring-foreground"
            >
              <CategoryIcon name={category.icon} className="size-5" />
            </CategoryBadge>
            <span className="w-full truncate text-center text-xs group-aria-pressed:font-medium">
              {category.name}
            </span>
          </button>
          {index === panelAfter && openNode && (
            <div
              role="group"
              aria-label={`${openNode.category.name}的子分類`}
              className="col-span-5 flex flex-wrap gap-2 rounded-xl bg-muted/60 p-2"
            >
              {value === openNode.category.id && (
                <button type="button" aria-pressed disabled={disabled} className={chipClass}>
                  <span className="truncate">{openNode.category.name}（不細分）</span>
                </button>
              )}
              {openNode.children.map((child) => (
                <button
                  key={child.id}
                  type="button"
                  aria-pressed={value === child.id}
                  disabled={disabled}
                  onClick={() => select(child.id)}
                  className={chipClass}
                >
                  <CategoryBadge color={categoryColor(child, openNode.category)} className="size-5">
                    <CategoryIcon name={child.icon ?? openNode.category.icon} className="size-3" />
                  </CategoryBadge>
                  <span className="truncate">{child.name}</span>
                </button>
              ))}
            </div>
          )}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * 多選分類（篩選、預算共用）：每個主分類一列，子分類在下方換行列出。
 * 選主分類就包含全部子分類，這時子分類顯示為已選、不能單獨取消。
 */
export function CategoryMultiPicker({
  tree,
  selected,
  onChange,
  label,
  isArchived,
}: {
  tree: readonly CategoryNode[];
  selected: readonly ID[];
  onChange: (change: (current: readonly ID[]) => ID[]) => void;
  label: string;
  isArchived?: (category: Category) => boolean;
}) {
  const childIdsOf = (rootId: ID) =>
    tree.find((n) => n.category.id === rootId)?.children.map((c) => c.id) ?? [];

  return (
    <div role="group" aria-label={label} className="divide-y overflow-hidden rounded-xl border">
      {tree.map(({ category, children }) => {
        const rootSelected = selected.includes(category.id);
        return (
          <div key={category.id}>
            <button
              type="button"
              aria-pressed={rootSelected}
              onClick={() => onChange((ids) => toggleCategoryId(ids, category.id, childIdsOf))}
              className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:bg-muted active:bg-muted"
            >
              <CategoryBadge color={categoryColor(category)} className="size-7">
                <CategoryIcon name={category.icon} className="size-4" />
              </CategoryBadge>
              <span className="min-w-0 flex-1 truncate font-medium">{category.name}</span>
              {isArchived?.(category) && (
                <span className="shrink-0 text-xs text-muted-foreground">已封存</span>
              )}
              <Check
                aria-hidden
                className={cn(
                  "size-4 shrink-0 text-primary",
                  rootSelected ? "opacity-100" : "opacity-0",
                )}
              />
            </button>
            {children.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-3 pb-2.5 pl-13">
                {children.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    aria-pressed={rootSelected || selected.includes(child.id)}
                    disabled={rootSelected}
                    onClick={() => onChange((ids) => toggleId(ids, child.id))}
                    className={cn(chipClass, "h-8 px-2.5 text-xs aria-pressed:text-primary")}
                  >
                    <CategoryBadge color={categoryColor(child, category)} className="size-5">
                      <CategoryIcon name={child.icon ?? category.icon} className="size-3" />
                    </CategoryBadge>
                    <span className="truncate">{child.name}</span>
                    {isArchived?.(child) && (
                      <span className="shrink-0 text-muted-foreground">（封存）</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
