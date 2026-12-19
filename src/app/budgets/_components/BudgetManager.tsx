"use client";

import { useEffect, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Pencil, PiggyBank, Plus } from "lucide-react";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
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
  budgetLineLabel,
  TOTAL_LINE_KEY,
  type BudgetLevel,
  type BudgetLineLabel,
  type BudgetLineStatus,
  type BudgetStatus,
} from "@/project-library/dataTransfer/budgets";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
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

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setEditing("new")}
      >
        <Plus /> 新增預算方案
      </Button>

      <p className="text-xs text-muted-foreground">
        只計支出，收入（含退款）與轉帳不計入；外幣支出以記帳時的匯率換算成{" "}
        {appConfig.defaultCurrency}。標「結轉」的分類，上個月的剩餘或超支會加減到本月的額度。
      </p>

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
  const alertAt = budgetAlertPercent(budget);
  const total = lines.find((l) => l.line.key === TOTAL_LINE_KEY);
  const categoryLines = lines.filter((l) => l.line.key !== TOTAL_LINE_KEY);
  // 行依分類樹排序（主分類後緊接它的子分類），所以主分類也在本方案時，子分類縮排在它底下；
  // 主分類不在本方案時不縮排，改顯示「主分類 › 子分類」，免得看起來掛在上一行底下
  const keys = new Set(categoryLines.map((l) => l.line.key));
  const rows = categoryLines.map((l) => {
    const label = budgetLineLabel(l.line.key, categoriesById);
    return { status: l, label, nested: !!label.parent && keys.has(label.parent.id) };
  });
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
          <span className="block text-xs text-muted-foreground">每月・提示門檻 {alertAt}%</span>
        </span>
        <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {total && <TotalSummary status={total} alertAt={alertAt} />}
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          還沒有填分類金額（總額改由分類加總），點上方編輯方案來設定。
        </p>
      )}
      {rows.length > 0 && (
        <ul className={cn("space-y-4", total && "border-t pt-3")} aria-label="分類">
          {rows.map(({ status: l, label, nested }) => (
            <li key={l.line.key} className={cn(nested && "ml-9")}>
              <BudgetLineRow status={l} label={label} alertAt={alertAt} nested={nested} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const levelText = (level: BudgetLevel) =>
  level === "over"
    ? "text-destructive"
    : level === "warning"
      ? "text-amber-600 dark:text-amber-400"
      : undefined;

/** 總額：方案的摘要（頂層分類行的加總），剩餘金額放大 */
function TotalSummary({ status, alertAt }: { status: BudgetLineStatus; alertAt: number }) {
  const { line, spent, available, remaining, percent, level, missingRateCount } = status;
  const currency = appConfig.defaultCurrency;
  return (
    <div className="space-y-1.5 rounded-lg bg-muted/50 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-muted-foreground">
          總額<span className="text-xs">（分類加總）</span>
          <LineTags line={line} />
        </span>
        <span className={cn("text-lg font-semibold tabular-nums", levelText(level))}>
          <span className="mr-1 text-xs font-normal">{remaining >= 0 ? "剩" : "超支"}</span>
          <Money amount={remaining} currency={currency} />
        </span>
      </div>
      <BudgetProgress status={status} alertAt={alertAt} label="總額" />
      <UsageText spent={spent} available={available} percent={percent} level={level} />
      {missingRateCount > 0 && <MissingRateNote count={missingRateCount} />}
    </div>
  );
}

function BudgetLineRow({
  status,
  label,
  alertAt,
  nested,
}: {
  status: BudgetLineStatus;
  label: BudgetLineLabel;
  alertAt: number;
  nested: boolean;
}) {
  const { line, spent, carryOver, available, remaining, percent, level, missingRateCount } = status;
  const currency = appConfig.defaultCurrency;
  const color = label.category ? categoryColor(label.category, label.parent) : undefined;
  const fullName = label.parentName ? `${label.parentName} › ${label.name}` : label.name;
  return (
    <div className="flex gap-2">
      <CategoryBadge color={color} className={cn(nested ? "mt-0.5 size-5" : "size-7")}>
        <CategoryIcon name={label.category?.icon} className={nested ? "size-3" : "size-4"} />
      </CategoryBadge>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-sm">
            {label.parentName && !nested && (
              <span className="text-muted-foreground">{label.parentName} › </span>
            )}
            {label.name}
            <LineTags line={line} />
          </span>
          <span className={cn("shrink-0 text-sm font-medium tabular-nums", levelText(level))}>
            <span className="mr-1 text-xs font-normal">{remaining >= 0 ? "剩" : "超支"}</span>
            <Money amount={remaining} currency={currency} />
          </span>
        </div>
        <BudgetProgress status={status} alertAt={alertAt} label={fullName} />
        <UsageText spent={spent} available={available} percent={percent} level={level} />
        {carryOver !== 0 && (
          <p className="text-xs text-muted-foreground">
            上限 <Money amount={line.limit} currency={currency} />
            {carryOver > 0 ? "，加上之前剩餘 " : "，扣掉之前超支 "}
            <Money amount={carryOver} currency={currency} />
          </p>
        )}
        {missingRateCount > 0 && <MissingRateNote count={missingRateCount} />}
      </div>
    </div>
  );
}

function LineTags({ line }: { line: BudgetLineStatus["line"] }) {
  return (
    <>
      {line.rolloverSince && <Tag>結轉</Tag>}
      {line.alertOff && <Tag>不提醒</Tag>}
    </>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="ml-1.5 rounded bg-muted px-1 py-0.5 align-middle text-[10px] font-normal text-muted-foreground">
      {children}
    </span>
  );
}

function BudgetProgress({
  status,
  alertAt,
  label,
}: {
  status: BudgetLineStatus;
  alertAt: number;
  label: string;
}) {
  const { line, percent, level } = status;
  return (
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
          level === "over" ? "bg-destructive" : level === "warning" ? "bg-amber-500" : "bg-primary",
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
  );
}

function UsageText({
  spent,
  available,
  percent,
  level,
}: {
  spent: number;
  available: number;
  percent: number;
  level: BudgetLevel;
}) {
  const currency = appConfig.defaultCurrency;
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      已用 <Money amount={spent} currency={currency} /> /{" "}
      <Money amount={available} currency={currency} />・
      <span className={levelText(level)}>{percent}%</span>
    </p>
  );
}

function MissingRateNote({ count }: { count: number }) {
  return (
    <p className="text-xs text-muted-foreground">
      {count} 筆外幣支出缺匯率未計入（點該筆交易補填匯率）
    </p>
  );
}
