"use client";

import { useId, useState, type FormEvent } from "react";
import dayjs from "dayjs";
import { ChevronDown, Trash2 } from "lucide-react";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { amountFromInput, amountToInput } from "@/project-library/dataTransfer/amountInput";
import {
  BUDGET_NAME_MAX_LENGTH,
  DEFAULT_BUDGET_ALERT_PERCENT,
  DEFAULT_BUDGET_NAME,
  subcategoryOverflow,
  TOTAL_LINE_KEY,
  validateBudget,
} from "@/project-library/dataTransfer/budgets";
import { buildCategoryTree, isCategoryArchived } from "@/project-library/dataTransfer/categories";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import type { Budget, BudgetCategoryLimit, Category, ID } from "@/project-library/interface/ledger";

/** 同 ProjectFormDialog：http 區網測試時沒有 crypto.randomUUID */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

const cleanAmount = (input: string) => input.replace(/[,\s]/g, "");

/**
 * 新增或編輯預算方案：名稱、總金額（選填）、各主分類／子分類金額（留空＝不納入管理）、
 * 提示門檻（總額與每個分類可各自關閉）、結轉、刪除。子分類加總超過主分類時提醒，但仍可儲存。
 */
export function BudgetFormDialog({
  budget,
  categories,
  onClose,
}: {
  /** 省略為新增 */
  budget?: Budget;
  categories: readonly Category[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const currency = appConfig.defaultCurrency;
  const [name, setName] = useState(budget?.name ?? "");
  const [totalInput, setTotalInput] = useState(
    budget?.totalLimit ? amountToInput(budget.totalLimit, currency) : "",
  );
  const [amounts, setAmounts] = useState<Record<ID, string>>(() =>
    Object.fromEntries(
      (budget?.categoryLimits ?? []).map((l) => [l.categoryId, amountToInput(l.limit, currency)]),
    ),
  );
  const [alertInput, setAlertInput] = useState(
    String(budget?.alertPercent ?? DEFAULT_BUDGET_ALERT_PERCENT),
  );
  /** 原本已在結轉的分類與起始月；儲存時沿用，不重設 */
  const originalRollover = new Map<ID, string>(
    (budget?.categoryLimits ?? []).flatMap((l) =>
      l.rolloverSince ? ([[l.categoryId, l.rolloverSince]] as [ID, string][]) : [],
    ),
  );
  const [rollover, setRollover] = useState<ReadonlySet<string>>(
    () => new Set(originalRollover.keys()),
  );
  const toggleRollover = (key: string, on: boolean) =>
    setRollover((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  // 已經在結轉的沿用原本的起始月；這次才開啟的從本月開始，不把之前的剩餘一次帶進來
  const rolloverSinceFor = (key: string) =>
    rollover.has(key) ? (originalRollover.get(key) ?? dayjs().format("YYYY-MM")) : undefined;
  /** 關閉門檻提醒的行：分類 id，或總額用 TOTAL_LINE_KEY */
  const [alertOff, setAlertOff] = useState<ReadonlySet<string>>(
    () =>
      new Set([
        ...(budget?.totalAlertOff ? [TOTAL_LINE_KEY] : []),
        ...(budget?.categoryLimits ?? []).filter((l) => l.alertOff).map((l) => l.categoryId),
      ]),
  );
  const toggleAlert = (key: string, on: boolean) =>
    setAlertOff((s) => {
      const next = new Set(s);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const alertId = useId();
  const totalId = useId();

  const hasAmount = (id: ID) => !!amounts[id]?.trim();
  // 已封存的分類只在原本就有填金額時列出，編輯舊方案才看得到、清得掉
  const tree = buildCategoryTree(categories, "expense")
    .map((node) => ({
      ...node,
      children: node.children.filter((c) => !isCategoryArchived(c, categories) || hasAmount(c.id)),
    }))
    .filter(
      (node) => !node.category.archived || hasAmount(node.category.id) || node.children.length > 0,
    );

  // 有填子分類金額的主分類一開始就展開
  const [expanded, setExpanded] = useState<ReadonlySet<ID>>(
    () =>
      new Set(
        buildCategoryTree(categories, "expense")
          .filter((n) =>
            n.children.some((c) => budget?.categoryLimits.some((l) => l.categoryId === c.id)),
          )
          .map((n) => n.category.id),
      ),
  );
  const toggleExpanded = (id: ID) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** 目前填的分類金額；不合法的輸入略過（儲存時再報錯） */
  function draftLimits(): BudgetCategoryLimit[] {
    const known = new Set(categories.map((c) => c.id));
    return Object.entries(amounts).flatMap(([categoryId, input]) => {
      if (!known.has(categoryId)) return [];
      const limit = amountFromInput(cleanAmount(input), currency);
      return limit === null ? [] : [{ categoryId, limit }];
    });
  }
  const overflow = new Map(
    subcategoryOverflow({ categoryLimits: draftLimits() }, categories).map((o) => [
      o.categoryId,
      o,
    ]),
  );

  // 分類加總：主分類有金額就以主分類為準（子分類包含在內），主分類沒填的子分類各自計入
  const draft = draftLimits();
  const draftLimitById = new Map(draft.map((l) => [l.categoryId, l.limit]));
  const categoryTotal = categories.reduce((sum, c) => {
    const limit = draftLimitById.get(c.id);
    if (limit === undefined) return sum;
    if (c.parentId && draftLimitById.has(c.parentId)) return sum;
    return sum + limit;
  }, 0);
  const parsedTotal = totalInput.trim() ? amountFromInput(cleanAmount(totalInput), currency) : null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      notifyChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      let totalLimit: number | undefined;
      if (totalInput.trim()) {
        const parsed = amountFromInput(cleanAmount(totalInput), currency);
        if (parsed === null) throw new Error("總金額要是大於 0 的金額");
        totalLimit = parsed;
      }
      const categoryById = new Map(categories.map((c) => [c.id, c]));
      const categoryLimits: BudgetCategoryLimit[] = [];
      for (const [categoryId, input] of Object.entries(amounts)) {
        if (!input.trim()) continue;
        const category = categoryById.get(categoryId);
        if (!category) continue;
        const limit = amountFromInput(cleanAmount(input), currency);
        if (limit === null) throw new Error(`「${category.name}」的金額要是大於 0 的金額`);
        const entry: BudgetCategoryLimit = { categoryId, limit };
        const rolloverSince = rolloverSinceFor(categoryId);
        if (rolloverSince) entry.rolloverSince = rolloverSince;
        if (alertOff.has(categoryId)) entry.alertOff = true;
        categoryLimits.push(entry);
      }
      const draft: Budget = {
        id: budget?.id ?? newId(),
        name: name.trim() || DEFAULT_BUDGET_NAME,
        categoryLimits,
      };
      if (totalLimit !== undefined) {
        draft.totalLimit = totalLimit;
        if (alertOff.has(TOTAL_LINE_KEY)) draft.totalAlertOff = true;
      }
      const alertPercent = Number(alertInput);
      // 預設值不存欄位
      if (alertPercent !== DEFAULT_BUDGET_ALERT_PERCENT) draft.alertPercent = alertPercent;
      validateBudget(draft);
      await source.saveBudget(draft);
    });
  }

  /** 結轉勾選：沒填金額時停用 */
  const rolloverToggle = (key: string, label: string, enabled: boolean) => (
    <label
      className={cn(
        "flex shrink-0 items-center gap-1 text-xs",
        !enabled && "text-muted-foreground opacity-50",
      )}
    >
      <input
        type="checkbox"
        checked={enabled && rollover.has(key)}
        disabled={!enabled}
        onChange={(e) => toggleRollover(key, e.target.checked)}
        aria-label={`${label}結轉到下個月`}
        className="size-4 accent-primary"
      />
      結轉
    </label>
  );

  /** 門檻提醒勾選：預設勾選；沒填金額時停用 */
  const alertToggle = (key: string, label: string, enabled: boolean) => (
    <label
      className={cn(
        "flex shrink-0 items-center gap-1 text-xs",
        !enabled && "text-muted-foreground opacity-50",
      )}
    >
      <input
        type="checkbox"
        checked={enabled && !alertOff.has(key)}
        disabled={!enabled}
        onChange={(e) => toggleAlert(key, e.target.checked)}
        aria-label={`${label}用到門檻時提醒`}
        className="size-4 accent-primary"
      />
      提醒
    </label>
  );

  const amountInput = (category: Category, small?: boolean) => (
    <>
      <Input
        value={amounts[category.id] ?? ""}
        onChange={(e) => setAmounts((a) => ({ ...a, [category.id]: e.target.value }))}
        inputMode="numeric"
        placeholder="不管理"
        aria-label={`${category.name}每月上限`}
        className={cn(
          "h-8 w-24 shrink-0 text-right text-sm tabular-nums placeholder:text-xs",
          small && "w-20",
        )}
        autoComplete="off"
      />
      {alertToggle(category.id, category.name, hasAmount(category.id))}
      {rolloverToggle(category.id, category.name, hasAmount(category.id))}
    </>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{budget ? "編輯預算方案" : "新增預算方案"}</DialogTitle>
          <DialogDescription className="sr-only">
            方案的總金額、各分類金額、提示門檻與結轉
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={BUDGET_NAME_MAX_LENGTH}
              placeholder={DEFAULT_BUDGET_NAME}
              className="h-10 text-base"
            />
          </label>

          <div className="space-y-1.5">
            <label htmlFor={totalId} className="block text-sm font-medium">
              每月總金額（{currency}，選填）
            </label>
            <div className="flex items-center gap-3">
              <Input
                id={totalId}
                value={totalInput}
                onChange={(e) => setTotalInput(e.target.value)}
                inputMode="numeric"
                placeholder="不限制總額"
                className="h-10 min-w-0 flex-1 text-base tabular-nums"
                autoComplete="off"
              />
              {alertToggle(TOTAL_LINE_KEY, "總金額", !!totalInput.trim())}
            </div>
            {parsedTotal !== null && (
              <p
                className={cn(
                  "text-xs tabular-nums",
                  categoryTotal > parsedTotal
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground",
                )}
              >
                分類金額合計 <Money amount={categoryTotal} currency={currency} />，
                {categoryTotal > parsedTotal ? (
                  <>
                    超過總金額 <Money amount={categoryTotal - parsedTotal} currency={currency} />
                  </>
                ) : (
                  <>
                    總金額還剩 <Money amount={parsedTotal - categoryTotal} currency={currency} />{" "}
                    未分配
                  </>
                )}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              算每個月的全部支出，包含沒填金額的分類；不結轉，每個月重新計算。
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">分類金額（每月）</legend>
            <ul className="divide-y rounded-lg border">
              {tree.map(({ category, children }) => {
                const open = expanded.has(category.id);
                const childCount = children.filter((c) => hasAmount(c.id)).length;
                const over = overflow.get(category.id);
                return (
                  <li key={category.id} className="space-y-2 p-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => children.length > 0 && toggleExpanded(category.id)}
                        disabled={children.length === 0}
                        aria-expanded={children.length > 0 ? open : undefined}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <CategoryBadge color={categoryColor(category)} className="size-8">
                          <CategoryIcon name={category.icon} className="size-4" />
                        </CategoryBadge>
                        <span className="min-w-0">
                          <span className="block truncate text-sm">
                            {category.name}
                            {isCategoryArchived(category, categories) && (
                              <span className="text-muted-foreground">（已封存）</span>
                            )}
                          </span>
                          {children.length > 0 && (
                            <span className="block text-xs text-muted-foreground">
                              {childCount > 0 ? `子分類已設 ${childCount} 個` : "子分類"}
                            </span>
                          )}
                        </span>
                        {children.length > 0 && (
                          <ChevronDown
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform",
                              open && "rotate-180",
                            )}
                            aria-hidden
                          />
                        )}
                      </button>
                      {amountInput(category)}
                    </div>
                    {open && children.length > 0 && (
                      <ul
                        className="ml-4 space-y-1.5 border-l-2 pl-3"
                        aria-label={`${category.name}的子分類`}
                      >
                        {children.map((c) => (
                          <li key={c.id} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {c.name}
                              {isCategoryArchived(c, categories) && (
                                <span className="text-muted-foreground">（已封存）</span>
                              )}
                            </span>
                            {amountInput(c, true)}
                          </li>
                        ))}
                      </ul>
                    )}
                    {over && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        子分類加總 <Money amount={over.childrenTotal} currency={currency} /> 超過「
                        {category.name}」的 <Money amount={over.limit} currency={currency} />
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor={alertId} className="block text-sm font-medium">
              用到幾 % 開始提示
            </label>
            <div className="flex items-center gap-2">
              <Input
                id={alertId}
                value={alertInput}
                onChange={(e) => setAlertInput(e.target.value.replace(/\D/g, ""))}
                inputMode="numeric"
                maxLength={3}
                className="h-10 w-20 text-base tabular-nums"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              只套用在有勾「提醒」的總額與分類；沒勾的不提示接近上限，超支仍會提示。
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            儲存
          </Button>
        </form>

        {budget && (
          <div className="border-t pt-4">
            <Button
              variant="destructive"
              size="lg"
              className="h-10 w-full"
              disabled={busy}
              onClick={() =>
                confirmDelete ? run(() => source.deleteBudget(budget.id)) : setConfirmDelete(true)
              }
            >
              <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除方案"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
