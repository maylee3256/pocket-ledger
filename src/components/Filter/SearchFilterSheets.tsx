"use client";

import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { useId, type ReactNode } from "react";
import { Check, Hash } from "lucide-react";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetFooter,
} from "@/components/BottomSheet/BottomSheet";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { Label } from "@/libs/design-system/components/label";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { groupAccounts } from "@/project-library/dataTransfer/accounts";
import { buildCategoryTree, isCategoryArchived } from "@/project-library/dataTransfer/categories";
import {
  resolveSearchPeriod,
  SEARCH_PERIOD_OPTIONS,
  toggleCategoryId,
  toggleId,
  type SearchFilters,
  type SearchPeriodPreset,
} from "@/project-library/dataTransfer/transactionSearch";
import type {
  Account,
  Category,
  CategoryKind,
  ID,
  ISODate,
  Tag,
} from "@/project-library/interface/ledger";

type PeriodChange = Pick<SearchFilters, "period" | "from" | "to">;
type SelectionChange = (change: (current: readonly ID[]) => ID[]) => void;

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 條件即點即生效（結果在表單背後就更新），「完成」只是關掉表單 */
function DoneFooter({ onClear, onDone }: { onClear?: () => void; onDone: () => void }) {
  return (
    <BottomSheetFooter className="flex gap-2">
      {onClear && (
        <Button variant="outline" size="lg" className="flex-1" onClick={onClear}>
          清除
        </Button>
      )}
      <Button size="lg" className="flex-1" onClick={onDone}>
        完成
      </Button>
    </BottomSheetFooter>
  );
}

/** 列表裡可勾選的一列；aria-pressed 讓螢幕閱讀器念出「已選取」 */
function OptionRow({
  pressed,
  disabled,
  onClick,
  children,
  role,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  role?: "radio";
}) {
  return (
    <button
      type="button"
      role={role}
      aria-pressed={role ? undefined : pressed}
      aria-checked={role ? pressed : undefined}
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:bg-muted active:bg-muted disabled:opacity-60"
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">{children}</span>
      <Check
        aria-hidden
        className={cn("size-4 shrink-0 text-primary", pressed ? "opacity-100" : "opacity-0")}
      />
    </button>
  );
}

const shortRange = (from?: ISODate, to?: ISODate) =>
  from && to ? `${from.slice(5).replace("-", "/")}–${to.slice(5).replace("-", "/")}` : "";

export function PeriodFilterSheet({
  open,
  onOpenChange,
  filters,
  today,
  onChange,
}: SheetProps & {
  filters: SearchFilters;
  today: ISODate;
  onChange: (period: PeriodChange) => void;
}) {
  const fromId = useId();
  const toId = useId();
  const select = (period: SearchPeriodPreset) => {
    if (period === "custom") {
      // 從預設期間切到自訂時，起訖先帶入目前的期間，只要微調就好
      const { from, to } = resolveSearchPeriod(filters, today);
      onChange({ period, from, to });
      return;
    }
    onChange({ period, from: undefined, to: undefined });
    onOpenChange(false);
  };
  const custom = filters.period === "custom";

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="期間">
      <BottomSheetBody>
        <div
          role="radiogroup"
          aria-label="期間"
          className="divide-y overflow-hidden rounded-xl border"
        >
          {SEARCH_PERIOD_OPTIONS.map((option) => {
            const range =
              option.value === "custom"
                ? undefined
                : resolveSearchPeriod({ ...filters, period: option.value }, today);
            return (
              <OptionRow
                key={option.value}
                role="radio"
                pressed={filters.period === option.value}
                onClick={() => select(option.value)}
              >
                <span className="font-medium">{option.label}</span>
                {range && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {option.value === "thisYear"
                      ? `${range.from?.slice(0, 4)} 年`
                      : shortRange(range.from, range.to)}
                  </span>
                )}
              </OptionRow>
            );
          })}
        </div>
        {custom && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={fromId}>起</Label>
              <Input
                id={fromId}
                type="date"
                value={filters.from ?? ""}
                max={filters.to}
                // 清空代表不限起日
                onChange={(e) =>
                  onChange({ period: "custom", from: e.target.value || undefined, to: filters.to })
                }
                className="h-10 text-base"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={toId}>訖</Label>
              <Input
                id={toId}
                type="date"
                value={filters.to ?? ""}
                min={filters.from}
                onChange={(e) =>
                  onChange({
                    period: "custom",
                    from: filters.from,
                    to: e.target.value || undefined,
                  })
                }
                className="h-10 text-base"
              />
            </div>
            <p className="col-span-2 text-xs text-muted-foreground">含起訖當天；留空代表不限。</p>
          </div>
        )}
      </BottomSheetBody>
      <DoneFooter onDone={() => onOpenChange(false)} />
    </BottomSheet>
  );
}

export function AccountFilterSheet({
  open,
  onOpenChange,
  accounts,
  selected,
  onChange,
}: SheetProps & {
  accounts: readonly Account[];
  selected: readonly ID[];
  onChange: SelectionChange;
}) {
  // 已封存的帳戶也列出（查舊帳），放在最後
  const { active, archived } = groupAccounts(accounts);
  const renderList = (list: Account[]) => (
    <div className="divide-y overflow-hidden rounded-xl border">
      {list.map((account) => (
        <OptionRow
          key={account.id}
          pressed={selected.includes(account.id)}
          onClick={() => onChange((ids) => toggleId(ids, account.id))}
        >
          <span className="min-w-0 truncate">{account.name}</span>
          {account.currency !== appConfig.defaultCurrency && (
            <span className="shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground">
              {account.currency}
            </span>
          )}
        </OptionRow>
      ))}
    </div>
  );

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="帳戶" description="可複選">
      <BottomSheetBody className="space-y-3">
        <p className="text-xs text-muted-foreground">可複選；轉帳的轉出或轉入帳戶符合都會列出。</p>
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">還沒有帳戶</p>}
        {active.length > 0 && renderList(active)}
        {archived.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="px-1 text-xs font-medium text-muted-foreground">已封存</h3>
            {renderList(archived)}
          </section>
        )}
      </BottomSheetBody>
      <DoneFooter
        onClear={selected.length ? () => onChange(() => []) : undefined}
        onDone={() => onOpenChange(false)}
      />
    </BottomSheet>
  );
}

const CATEGORY_SECTIONS: readonly { kind: CategoryKind; label: string }[] = [
  { kind: "expense", label: "支出分類" },
  { kind: "income", label: "收入分類" },
];

export function CategoryFilterSheet({
  open,
  onOpenChange,
  categories,
  selected,
  onChange,
}: SheetProps & {
  categories: readonly Category[];
  selected: readonly ID[];
  onChange: SelectionChange;
}) {
  const childIdsOf = (rootId: ID) =>
    categories.filter((c) => c.parentId === rootId).map((c) => c.id);
  const archivedLabel = (category: Category) =>
    isCategoryArchived(category, categories) ? (
      <span className="shrink-0 text-xs text-muted-foreground">已封存</span>
    ) : null;

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title="分類"
      description="可複選"
      size="full"
    >
      <BottomSheetBody className="space-y-4">
        <p className="text-xs text-muted-foreground">可複選；選主分類會包含它的所有子分類。</p>
        {CATEGORY_SECTIONS.map(({ kind, label }) => {
          const tree = buildCategoryTree(categories, kind);
          if (tree.length === 0) return null;
          return (
            <section key={kind} className="space-y-1.5">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{label}</h3>
              <div className="divide-y overflow-hidden rounded-xl border">
                {tree.map(({ category, children }) => {
                  const rootSelected = selected.includes(category.id);
                  return (
                    <div key={category.id}>
                      <OptionRow
                        pressed={rootSelected}
                        onClick={() =>
                          onChange((ids) => toggleCategoryId(ids, category.id, childIdsOf))
                        }
                      >
                        <CategoryBadge color={categoryColor(category)} className="size-7">
                          <CategoryIcon name={category.icon} className="size-4" />
                        </CategoryBadge>
                        <span className="min-w-0 truncate font-medium">{category.name}</span>
                        {archivedLabel(category)}
                      </OptionRow>
                      {children.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 px-3 pb-2.5 pl-13">
                          {children.map((child) => (
                            <button
                              key={child.id}
                              type="button"
                              // 主分類已選時子分類已包含在內，顯示為選取但不能單獨取消
                              aria-pressed={rootSelected || selected.includes(child.id)}
                              disabled={rootSelected}
                              onClick={() => onChange((ids) => toggleId(ids, child.id))}
                              className="flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                            >
                              <CategoryBadge
                                color={categoryColor(child, category)}
                                className="size-5"
                              >
                                <CategoryIcon
                                  name={child.icon ?? category.icon}
                                  className="size-3"
                                />
                              </CategoryBadge>
                              {child.name}
                              {child.archived && (
                                <span className="text-muted-foreground">（封存）</span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        {categories.length === 0 && <p className="text-sm text-muted-foreground">還沒有分類</p>}
      </BottomSheetBody>
      <DoneFooter
        onClear={selected.length ? () => onChange(() => []) : undefined}
        onDone={() => onOpenChange(false)}
      />
    </BottomSheet>
  );
}

/** T06 標籤篩選：貼了任一個所選標籤就列出 */
export function TagFilterSheet({
  open,
  onOpenChange,
  tags,
  selected,
  onChange,
}: SheetProps & {
  tags: readonly Tag[];
  selected: readonly ID[];
  onChange: SelectionChange;
}) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="標籤" description="可複選">
      <BottomSheetBody className="space-y-3">
        <p className="text-xs text-muted-foreground">可複選；貼了任一個所選標籤的交易都會列出。</p>
        {tags.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            還沒有標籤。記帳時在表單的「標籤」欄新增，或到「設定 → 標籤」管理。
          </p>
        ) : (
          <div className="divide-y overflow-hidden rounded-xl border">
            {tags.map((tag) => (
              <OptionRow
                key={tag.id}
                pressed={selected.includes(tag.id)}
                onClick={() => onChange((ids) => toggleId(ids, tag.id))}
              >
                <Hash className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">{tag.name}</span>
              </OptionRow>
            ))}
          </div>
        )}
      </BottomSheetBody>
      <DoneFooter
        onClear={selected.length ? () => onChange(() => []) : undefined}
        onDone={() => onOpenChange(false)}
      />
    </BottomSheet>
  );
}
