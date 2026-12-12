"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import dayjs from "dayjs";
import { Trash2 } from "lucide-react";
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
  budgetScope,
  DEFAULT_BUDGET_ALERT_PERCENT,
  validateBudget,
  type BudgetScope,
} from "@/project-library/dataTransfer/budgets";
import { buildCategoryTree, isCategoryArchived } from "@/project-library/dataTransfer/categories";
import { formatMonthHeading } from "@/project-library/dataTransfer/dailyGroups";
import { selectableProjects } from "@/project-library/dataTransfer/projects";
import type { Budget, Category, ID, Project } from "@/project-library/interface/ledger";

const fieldClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

const SCOPE_OPTIONS: readonly { value: BudgetScope; label: string }[] = [
  { value: "total", label: "總預算" },
  { value: "category", label: "分類" },
  { value: "project", label: "專案" },
];

/** 同 ProjectFormDialog：http 區網測試時沒有 crypto.randomUUID */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * 新增或編輯預算：範圍（總預算／分類／專案）、上限（主幣別）、提示門檻、刪除。
 * 名稱留空時用範圍自動命名（例如「每月總預算」「餐飲、交通」「東京旅行」）。
 */
export function BudgetFormDialog({
  budget,
  categories,
  projects,
  onClose,
}: {
  /** 省略為新增 */
  budget?: Budget;
  categories: readonly Category[];
  projects: readonly Project[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const currency = appConfig.defaultCurrency;
  const [name, setName] = useState(budget?.name ?? "");
  const [scope, setScope] = useState<BudgetScope>(budget ? budgetScope(budget) : "total");
  const [categoryIds, setCategoryIds] = useState<ID[]>(budget?.categoryIds ?? []);
  const [projectId, setProjectId] = useState<ID | "">(budget?.projectId ?? "");
  const [wholeProject, setWholeProject] = useState(budget?.period === "custom");
  const [limitInput, setLimitInput] = useState(budget ? amountToInput(budget.limit, currency) : "");
  const [alertInput, setAlertInput] = useState(
    String(budget?.alertPercent ?? DEFAULT_BUDGET_ALERT_PERCENT),
  );
  // X06：舊預算沒有 rolloverSince，預設不結轉
  const [rollover, setRollover] = useState(!!budget?.rolloverSince);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const alertId = useId();

  // 已封存的分類與專案只在原本就選了時列出，編輯舊預算才選得回原值
  const tree = buildCategoryTree(categories, "expense")
    .map((node) => ({
      ...node,
      children: node.children.filter(
        (c) => !isCategoryArchived(c, categories) || categoryIds.includes(c.id),
      ),
    }))
    .filter(
      (node) =>
        !node.category.archived ||
        categoryIds.includes(node.category.id) ||
        node.children.length > 0,
    );
  const projectOptions = selectableProjects(projects, budget?.projectId);
  const categoryName = (id: ID) => categories.find((c) => c.id === id)?.name ?? "";
  const autoName =
    scope === "total"
      ? "每月總預算"
      : scope === "category"
        ? categoryIds.map(categoryName).filter(Boolean).join("、").slice(0, BUDGET_NAME_MAX_LENGTH)
        : (projects.find((p) => p.id === projectId)?.name ?? "").slice(0, BUDGET_NAME_MAX_LENGTH);

  function toggleCategory(id: ID) {
    setCategoryIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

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
      const limit = amountFromInput(limitInput.replace(/[,\s]/g, ""), currency);
      if (limit === null) throw new Error("請輸入上限金額");
      const alertPercent = Number(alertInput);
      if (scope === "project" && !projectId) throw new Error("請選擇專案");
      const draft: Budget = {
        id: budget?.id ?? newId(),
        name: name.trim() || autoName,
        period: scope === "project" && wholeProject ? "custom" : "monthly",
        limit,
      };
      // 主分類已含子分類，同時勾了子分類就不必另外存
      if (scope === "category") {
        draft.categoryIds = categoryIds.filter((id) => {
          const parentId = categories.find((c) => c.id === id)?.parentId;
          return !parentId || !categoryIds.includes(parentId);
        });
      }
      if (scope === "project") draft.projectId = projectId;
      // 預設值不存欄位，跟沒設過的舊資料長得一樣
      if (alertPercent !== DEFAULT_BUDGET_ALERT_PERCENT) draft.alertPercent = alertPercent;
      // 已經在結轉的沿用原本的起始月；這次才開啟的從本月開始，不把之前的剩餘一次帶進來
      if (rollover && draft.period === "monthly") {
        draft.rolloverSince = budget?.rolloverSince ?? dayjs().format("YYYY-MM");
      }
      validateBudget(draft);
      await source.saveBudget(draft);
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{budget ? "編輯預算" : "新增預算"}</DialogTitle>
          <DialogDescription className="sr-only">
            預算的範圍、上限、提示門檻與結轉
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div
            role="radiogroup"
            aria-label="範圍"
            className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
          >
            {SCOPE_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={scope === o.value}
                onClick={() => setScope(o.value)}
                className="h-9 rounded-md text-sm font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
              >
                {o.label}
              </button>
            ))}
          </div>

          {scope === "total" && <p className="text-xs text-muted-foreground">每個月的全部支出。</p>}

          {scope === "category" && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">支出分類（可多選）</legend>
              <p className="text-xs text-muted-foreground">選主分類會包含它底下的子分類。</p>
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {tree.map((node) => (
                  <div key={node.category.id} className="flex flex-wrap gap-1.5">
                    <Chip
                      pressed={categoryIds.includes(node.category.id)}
                      onClick={() => toggleCategory(node.category.id)}
                    >
                      {node.category.name}
                    </Chip>
                    {node.children.map((c) => (
                      <Chip
                        key={c.id}
                        small
                        pressed={
                          categoryIds.includes(c.id) || categoryIds.includes(node.category.id)
                        }
                        disabled={categoryIds.includes(node.category.id)}
                        onClick={() => toggleCategory(c.id)}
                      >
                        {c.name}
                      </Chip>
                    ))}
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          {scope === "project" && (
            <div className="space-y-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">專案</span>
                <select
                  className={fieldClass}
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                >
                  <option value="">請選擇</option>
                  {projectOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.archived ? "（已封存）" : ""}
                    </option>
                  ))}
                </select>
              </label>
              {projectOptions.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  還沒有專案，請先到「設定 → 專案」新增。
                </p>
              )}
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">期間</span>
                <select
                  className={fieldClass}
                  value={wholeProject ? "custom" : "monthly"}
                  onChange={(e) => setWholeProject(e.target.value === "custom")}
                >
                  <option value="custom">整個專案（不分月份）</option>
                  <option value="monthly">每月</option>
                </select>
              </label>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">上限（{currency}）</span>
            <Input
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              inputMode="numeric"
              placeholder="例如 20000"
              className="h-10 text-base tabular-nums"
              autoComplete="off"
            />
          </label>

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
              <span className="text-sm text-muted-foreground">%，超過上限一定會提示</span>
            </div>
          </div>

          {!(scope === "project" && wholeProject) && (
            <label className="flex items-start gap-3 rounded-lg border p-3">
              <input
                type="checkbox"
                checked={rollover}
                onChange={(e) => setRollover(e.target.checked)}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">結轉到下個月</span>
                <span className="block text-xs text-muted-foreground">
                  {rollover
                    ? `每月的剩餘加到下個月，超支從下個月扣；從${formatMonthHeading(budget?.rolloverSince ?? dayjs().format("YYYY-MM"))}開始累計。`
                    : "關閉時每個月各自重新計算。"}
                </span>
              </span>
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={BUDGET_NAME_MAX_LENGTH}
              placeholder={autoName || "選填"}
              className="h-10 text-base"
            />
          </label>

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
              <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除預算"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Chip({
  pressed,
  disabled,
  small,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  small?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex shrink-0 items-center rounded-full border px-3 whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium",
        small ? "h-8 text-xs" : "h-9 text-sm",
      )}
    >
      {children}
    </button>
  );
}
