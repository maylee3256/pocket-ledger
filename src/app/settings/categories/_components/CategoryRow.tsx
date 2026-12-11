"use client";

import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import type { Category } from "@/project-library/interface/ledger";

/** 一列分類：點名稱開編輯；右側是新增子分類與同層上移／下移 */
export function CategoryRow({
  category,
  parentArchived = false,
  isFirst,
  isLast,
  onEdit,
  onMove,
  onAddChild,
}: {
  category: Category;
  /** 子分類用：主分類封存時一併視為封存 */
  parentArchived?: boolean;
  isFirst: boolean;
  isLast: boolean;
  onEdit: () => void;
  onMove: (direction: -1 | 1) => void;
  onAddChild?: () => void;
}) {
  const isChild = Boolean(category.parentId);
  const status = category.archived ? "已封存" : parentArchived ? "隨主分類封存" : null;

  return (
    <div className={cn("flex items-center gap-1 pr-2", isChild && "pl-8")}>
      <button
        type="button"
        onClick={onEdit}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full",
            isChild
              ? "size-7 bg-muted text-muted-foreground"
              : "size-9 bg-primary text-primary-foreground",
            status && "opacity-50",
          )}
        >
          <CategoryIcon name={category.icon} className={isChild ? "size-4" : "size-5"} />
        </span>
        <span className={cn("min-w-0 flex-1 truncate", status && "text-muted-foreground")}>
          {category.name}
        </span>
        {status && <span className="shrink-0 text-xs text-muted-foreground">{status}</span>}
      </button>
      {onAddChild && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={`在「${category.name}」底下新增子分類`}
          onClick={onAddChild}
        >
          <Plus />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label={`上移「${category.name}」`}
        disabled={isFirst}
        onClick={() => onMove(-1)}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`下移「${category.name}」`}
        disabled={isLast}
        onClick={() => onMove(1)}
      >
        <ChevronDown />
      </Button>
    </div>
  );
}
