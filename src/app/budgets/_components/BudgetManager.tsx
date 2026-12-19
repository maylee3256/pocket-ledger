"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Pencil, PiggyBank, Plus } from "lucide-react";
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
  TOTAL_LINE_KEY,
  type BudgetLineStatus,
  type BudgetStatus,
} from "@/project-library/dataTransfer/budgets";
import { addMonths, formatMonthHeading } from "@/project-library/dataTransfer/dailyGroups";
import { loadBudgetStatuses } from "@/project-library/fetcher/budgetStatus";
import type { Budget, Category, ID } from "@/project-library/interface/ledger";
import { BudgetFormDialog } from "./BudgetFormDialog";

interface Loaded {
  month: string;
  statuses: BudgetStatus[];
  categories: Category[];
}

type Editing = Budget | "new" | null;

/**
 * 預算方案（X05）列表：選一個月份，每個方案一張卡片，列出總額與各分類的已用、剩餘與進度。
 * 已用金額每次依月份即時從交易算出，所以換月就重新計算。點方案標題編輯。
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
    ])
      .then(([statuses, categories]) => {
        if (!cancelled) setLoaded({ month, statuses, categories });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  const current = loaded?.month === month ? loaded : undefined;
  const categoriesById = new Map(loaded?.categories.map((c) => [c.id, c]));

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
            還沒有預算方案。設定每月總額或各分類的上限，接近或超過時首頁會提示。
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="預算方案">
          {current?.statuses.map((status) => (
            <li key={status.budget.id}>
              <BudgetCard
                status={status}
                categoriesById={categoriesById}
                onEdit={() => setEditing(status.budget)}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted-foreground">
        只計支出，收入（含退款）與轉帳不計入；外幣支出以記帳時的匯率換算成{" "}
        {appConfig.defaultCurrency}。標「結轉」的分類，上個月的剩餘或超支會加減到本月的額度。
      </p>

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setEditing("new")}
      >
        <Plus /> 新增預算方案
      </Button>

      {editing && loaded && (
        <BudgetFormDialog
          key={editing === "new" ? "new" : editing.id}
          budget={editing === "new" ? undefined : editing}
          categories={loaded.categories}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function BudgetCard({
  status,
  categoriesById,
  onEdit,
}: {
  status: BudgetStatus;
  categoriesById: ReadonlyMap<ID, Category>;
  onEdit: () => void;
}) {
  const { budget, lines } = status;
  const lineLabel = (line: BudgetLineStatus["line"]) =>
    line.key === TOTAL_LINE_KEY
      ? "總額"
      : (categoriesById.get(line.key)?.name ?? "（已刪除的分類）");
  const isSub = (line: BudgetLineStatus["line"]) =>
    line.key !== TOTAL_LINE_KEY && !!categoriesById.get(line.key)?.parentId;
  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={budget.name}>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`編輯預算方案「${budget.name}」`}
        className="flex w-full items-center justify-between gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{budget.name}</span>
          <span className="block text-xs text-muted-foreground">
            每月・提示門檻 {budgetAlertPercent(budget)}%
          </span>
        </span>
        <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <ul className="space-y-3">
        {lines.map((l) => (
          <li key={l.line.key} className={cn(isSub(l.line) && "ml-4 border-l-2 pl-3")}>
            <BudgetLineRow
              status={l}
              label={lineLabel(l.line)}
              alertAt={budgetAlertPercent(budget)}
              emphasize={l.line.key === TOTAL_LINE_KEY}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function BudgetLineRow({
  status,
  label,
  alertAt,
  emphasize,
}: {
  status: BudgetLineStatus;
  label: string;
  alertAt: number;
  emphasize?: boolean;
}) {
  const { line, spent, carryOver, available, remaining, percent, level, missingRateCount } = status;
  const currency = appConfig.defaultCurrency;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className={cn("min-w-0 truncate text-sm", emphasize && "font-medium")}>
          {label}
          {line.rolloverSince && (
            <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">
              結轉
            </span>
          )}
          {line.alertOff && (
            <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">
              不提醒
            </span>
          )}
        </span>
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
      <div
        className="relative h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(percent, 100)}
        aria-label={`${label}已用比例`}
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
        {/* 提示門檻的刻度；關閉門檻提醒的行不畫 */}
        {!line.alertOff && (
          <div
            className="absolute inset-y-0 w-px bg-foreground/30"
            style={{ left: `${alertAt}%` }}
            aria-hidden
          />
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          已用 <Money amount={spent} currency={currency} flow="out" /> /{" "}
          <Money amount={available} currency={currency} />
        </span>
        <span className={cn("shrink-0", level === "over" && "text-destructive")}>
          {remaining >= 0 ? "剩 " : "超支 "}
          <Money amount={remaining} currency={currency} />
        </span>
      </div>
      {carryOver !== 0 && (
        <p className="text-xs text-muted-foreground">
          上限 <Money amount={line.limit} currency={currency} />
          {carryOver > 0 ? "，加上之前剩餘 " : "，扣掉之前超支 "}
          <Money amount={carryOver} currency={currency} />
        </p>
      )}
      {missingRateCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {missingRateCount} 筆外幣支出缺匯率未計入（點該筆交易補填匯率）
        </p>
      )}
    </div>
  );
}
