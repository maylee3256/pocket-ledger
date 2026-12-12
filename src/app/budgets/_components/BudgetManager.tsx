"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  budgetAlertPercent,
  budgetScope,
  type BudgetStatus,
} from "@/project-library/dataTransfer/budgets";
import { addMonths, formatMonthHeading } from "@/project-library/dataTransfer/dailyGroups";
import { loadBudgetStatuses } from "@/project-library/fetcher/budgetStatus";
import type { Budget, Category, ID, Project } from "@/project-library/interface/ledger";
import { BudgetFormDialog } from "./BudgetFormDialog";

interface Loaded {
  month: string;
  statuses: BudgetStatus[];
  categories: Category[];
  projects: Project[];
}

type Editing = Budget | "new" | null;

/**
 * 預算（X05）列表：選一個月份看每個預算的已用、剩餘與進度。已用金額每次依月份即時從交易算出，
 * 所以換月就重新計算；「整個專案」的預算不分月份。點一列編輯。
 */
export function BudgetManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const thisMonth = dayjs().format("YYYY-MM");
  const [month, setMonth] = useState(thisMonth);
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadBudgetStatuses(source, month, appConfig.defaultCurrency),
      source.listCategories(),
      source.listProjects(),
    ])
      .then(([statuses, categories, projects]) => {
        if (!cancelled) setLoaded({ month, statuses, categories, projects });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  const current = loaded?.month === month ? loaded : undefined;
  const categoriesById = new Map(loaded?.categories.map((c) => [c.id, c]));
  const projectsById = new Map(loaded?.projects.map((p) => [p.id, p]));

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          aria-label="上個月"
          onClick={() => setMonth(addMonths(month, -1))}
        >
          <ChevronLeft />
        </Button>
        <div className="flex flex-col items-center">
          <span className="font-medium tabular-nums" aria-live="polite">
            {formatMonthHeading(month)}
          </span>
          {month !== thisMonth && (
            <button
              type="button"
              className="text-xs text-primary underline-offset-2 hover:underline"
              onClick={() => setMonth(thisMonth)}
            >
              回到本月
            </button>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="下個月"
          onClick={() => setMonth(addMonths(month, 1))}
        >
          <ChevronRight />
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取預算：{error}
        </p>
      )}

      {!loaded ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : loaded.statuses.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <PiggyBank className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">
            還沒有預算。設定每月上限，接近或超過時首頁會提示。
          </p>
        </div>
      ) : (
        <ul className="space-y-2" aria-label="預算">
          {current?.statuses.map((status) => (
            <li key={status.budget.id}>
              <BudgetRow
                status={status}
                scopeLabel={describeScope(status.budget, categoriesById, projectsById)}
                onEdit={() => setEditing(status.budget)}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted-foreground">
        只計支出，收入（含退款）與轉帳不計入；外幣支出以記帳時的匯率換算成{" "}
        {appConfig.defaultCurrency}。開啟結轉的預算，上個月的剩餘或超支會加減到本月的額度。
      </p>

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setEditing("new")}
      >
        <Plus /> 新增預算
      </Button>

      {editing && loaded && (
        <BudgetFormDialog
          key={editing === "new" ? "new" : editing.id}
          budget={editing === "new" ? undefined : editing}
          categories={loaded.categories}
          projects={loaded.projects}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function describeScope(
  budget: Budget,
  categoriesById: ReadonlyMap<ID, Category>,
  projectsById: ReadonlyMap<ID, Project>,
): string {
  const period =
    (budget.period === "monthly" ? "每月" : budget.period === "yearly" ? "每年" : "整個專案") +
    (budget.rolloverSince ? "結轉" : "");
  switch (budgetScope(budget)) {
    case "total":
      return `${period}・全部支出`;
    case "category":
      return `${period}・${(budget.categoryIds ?? []).map((id) => categoriesById.get(id)?.name ?? "（已刪除的分類）").join("、")}`;
    case "project":
      return `${period}・專案「${projectsById.get(budget.projectId!)?.name ?? "（已刪除）"}」`;
  }
}

function BudgetRow({
  status,
  scopeLabel,
  onEdit,
}: {
  status: BudgetStatus;
  scopeLabel: string;
  onEdit: () => void;
}) {
  const { budget, spent, carryOver, available, remaining, percent, level, missingRateCount } =
    status;
  const currency = appConfig.defaultCurrency;
  const alertAt = budgetAlertPercent(budget);
  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={`編輯預算「${budget.name}」，已用 ${percent}%`}
      className="w-full space-y-2 rounded-xl border p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{budget.name}</span>
        <span
          className={cn(
            "shrink-0 text-sm font-medium tabular-nums",
            level === "over" && "text-destructive",
            level === "warning" && "text-amber-600 dark:text-amber-400",
          )}
        >
          {percent}%
        </span>
      </div>
      <p className="truncate text-xs text-muted-foreground">{scopeLabel}</p>
      <div
        className="relative h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(percent, 100)}
        aria-label={`${budget.name}已用比例`}
      >
        <div
          className={cn(
            "h-full rounded-full",
            level === "over"
              ? "bg-destructive"
              : level === "warning"
                ? "bg-amber-500"
                : "bg-primary",
          )}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
        {/* 提示門檻的刻度 */}
        <div
          className="absolute inset-y-0 w-px bg-foreground/30"
          style={{ left: `${alertAt}%` }}
          aria-hidden
        />
      </div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-muted-foreground">
          已用 <Money amount={spent} currency={currency} /> /{" "}
          <Money amount={available} currency={currency} />
        </span>
        <span className={cn("shrink-0", level === "over" && "text-destructive")}>
          {remaining >= 0 ? "剩 " : "超支 "}
          <Money amount={Math.abs(remaining)} currency={currency} />
        </span>
      </div>
      {carryOver !== 0 && (
        <p className="text-xs text-muted-foreground">
          上限 <Money amount={budget.limit} currency={currency} />
          {carryOver > 0 ? "，加上之前剩餘 " : "，扣掉之前超支 "}
          <Money amount={Math.abs(carryOver)} currency={currency} />
        </p>
      )}
      {missingRateCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {missingRateCount} 筆外幣支出缺匯率未計入（點該筆交易補填匯率）
        </p>
      )}
    </button>
  );
}
