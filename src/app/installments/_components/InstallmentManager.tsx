"use client";

import { transactionColor } from "@/project-library/dataTransfer/categoryColors";
import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { CalendarRange, ChevronRight, Plus } from "lucide-react";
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
import { defaultRateFor, latestRates } from "@/project-library/dataTransfer/currency";
import { describeTransaction } from "@/project-library/dataTransfer/dailyGroups";
import {
  groupInstallments,
  paidInstallmentCount,
  type InstallmentGroup,
} from "@/project-library/dataTransfer/installments";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, CurrencyCode, Project } from "@/project-library/interface/ledger";
import { InstallmentSheet } from "./InstallmentSheet";

export interface InstallmentLists {
  groups: InstallmentGroup[];
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  /** 外幣 → 新分期的預設匯率（同幣別上一次用的值），跟記帳表單同一套 */
  rateDefaults: Map<CurrencyCode, string>;
}

interface SheetState {
  open: boolean;
  /** 每次開啟換新，表單重建 */
  key: number;
  group?: InstallmentGroup;
}

/**
 * 分期（X02）列表：每一組顯示總額、已到期幾期、每期日期範圍。新增、整組修改都用記帳表單
 * （TransactionForm 的 recurring 模式），金額欄是總額。每一期是一般交易，也能在明細個別修改或刪除。
 */
export function InstallmentManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [lists, setLists] = useState<InstallmentLists>();
  const [error, setError] = useState<string>();
  const [sheet, setSheet] = useState<SheetState>({ open: false, key: 0 });

  useEffect(() => {
    let cancelled = false;
    // 分期沒有索引，讀全部交易在記憶體分組（同 D04 匯入比對指紋）
    Promise.all([
      source.listTransactions(),
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
    ])
      .then(([transactions, accounts, categories, projects]) => {
        const primary = appConfig.defaultCurrency;
        const latest = latestRates(transactions, accounts, primary);
        const rateDefaults = new Map(
          [...new Set(accounts.map((a) => a.currency))]
            .filter((c) => c !== primary)
            .map((c) => [c, defaultRateFor(c, latest, accounts)] as const)
            .filter(([, r]) => r),
        );
        if (!cancelled) {
          setLists({
            groups: groupInstallments(transactions),
            accounts,
            categories,
            projects,
            rateDefaults,
          });
        }
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const openSheet = (group?: InstallmentGroup) =>
    setSheet((s) => ({ open: true, key: s.key + 1, group }));

  const accountsById = new Map(lists?.accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(lists?.categories.map((c) => [c.id, c]));
  const projectsById = new Map(lists?.projects.map((p) => [p.id, p]));
  const today = todayISO();

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        信用卡分期、分期付款這類總額固定的收支。輸入總額與期數，會一次記好每個月的那一期，除不盡的尾數放在最後一期。
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取分期：{error}
        </p>
      )}

      {!lists ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : lists.groups.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <CalendarRange className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有分期</p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="分期">
          {lists.groups.map((group) => {
            const first = group.transactions[0];
            const d = describeTransaction(
              { ...first, installment: undefined },
              accountsById,
              categoriesById,
              projectsById,
            );
            const paid = paidInstallmentCount(group, today);
            const done = paid >= group.transactions.length;
            const title = first.note || d.title;
            return (
              <li key={group.groupId}>
                <button
                  type="button"
                  onClick={() => openSheet(group)}
                  aria-label={`修改分期「${title}」`}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <CategoryBadge
                    color={transactionColor(first, accountsById, categoriesById)}
                    className="size-9"
                  >
                    <CategoryIcon name={d.icon} className="size-4" />
                  </CategoryBadge>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("truncate", done && "text-muted-foreground")}>{title}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {group.count} 期・已到期 {paid}/{group.count}
                      {group.transactions.length < group.count &&
                        `（${group.count - group.transactions.length} 期已刪除）`}
                    </span>
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {formatDate(group.firstDate)} – {formatDate(group.lastDate)}・{d.accountLabel}
                    </span>
                  </span>
                  <Money
                    amount={group.total}
                    currency={d.currency}
                    tone={first.type}
                    className="shrink-0 text-sm font-medium"
                  />
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!lists}
        onClick={() => openSheet()}
      >
        <Plus /> 新增分期
      </Button>

      {lists && (
        <InstallmentSheet
          open={sheet.open}
          onOpenChange={(open) => setSheet((s) => ({ ...s, open }))}
          formKey={sheet.key}
          group={sheet.group}
          lists={lists}
        />
      )}
    </div>
  );
}

function formatDate(date: string): string {
  const d = dayjs(date);
  return d.year() === dayjs().year() ? d.format("M/D") : d.format("YYYY/M/D");
}
