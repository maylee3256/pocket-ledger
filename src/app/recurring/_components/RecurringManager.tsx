"use client";

import { transactionColor } from "@/project-library/dataTransfer/categoryColors";
import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronRight, Plus, Repeat } from "lucide-react";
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
  describeRecurrence,
  isRecurringRuleEnded,
  transactionFromRule,
} from "@/project-library/dataTransfer/recurring";
import type {
  Account,
  Category,
  CurrencyCode,
  Project,
  RecurringRule,
} from "@/project-library/interface/ledger";
import { RecurringRuleSheet } from "./RecurringRuleSheet";

export interface RecurringLists {
  rules: RecurringRule[];
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  /** 外幣 → 新規則的預設匯率（同幣別上一次用的值），跟記帳表單同一套 */
  rateDefaults: Map<CurrencyCode, string>;
}

interface SheetState {
  open: boolean;
  /** 每次開啟換新，表單重建 */
  key: number;
  rule?: RecurringRule;
}

/**
 * 週期交易（X01）規則列表。新增、修改都用同一張記帳表單（TransactionForm 的 recurring 模式），
 * 金額鍵盤、外幣匯率、分類選擇跟記一筆完全一樣。補產生在 App 開啟與回到前景時自動進行
 * （LedgerSourceProvider），存檔後也立即補一次。
 */
export function RecurringManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [lists, setLists] = useState<RecurringLists>();
  const [error, setError] = useState<string>();
  const [sheet, setSheet] = useState<SheetState>({ open: false, key: 0 });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listRecurringRules(),
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
    ])
      .then(async ([rules, accounts, categories, projects]) => {
        const primary = appConfig.defaultCurrency;
        const foreign = [...new Set(accounts.map((a) => a.currency))].filter((c) => c !== primary);
        // 沒有外幣帳戶就不必讀全部交易
        const latest =
          foreign.length > 0
            ? latestRates(await source.listTransactions(), accounts, primary)
            : new Map();
        const rateDefaults = new Map(
          foreign
            .map((c) => [c, defaultRateFor(c, latest, accounts)] as const)
            .filter(([, r]) => r),
        );
        if (!cancelled) setLists({ rules, accounts, categories, projects, rateDefaults });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const openSheet = (rule?: RecurringRule) =>
    setSheet((s) => ({ open: true, key: s.key + 1, rule }));

  const accountsById = new Map(lists?.accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(lists?.categories.map((c) => [c.id, c]));
  const projectsById = new Map(lists?.projects.map((p) => [p.id, p]));

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        房租、訂閱、薪水這類固定的收支。每次開啟 App 時，會把到今天為止該記的期數自動補記成交易；
        記好的交易跟手動記的一樣，可以個別修改或刪除。
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取週期交易：{error}
        </p>
      )}

      {!lists ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : lists.rules.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <Repeat className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有週期交易</p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="週期交易">
          {lists.rules.map((rule) => {
            const d = describeTransaction(
              transactionFromRule(rule),
              accountsById,
              categoriesById,
              projectsById,
            );
            const ended = isRecurringRuleEnded(rule);
            const title = rule.template.note || d.title;
            return (
              <li key={rule.id}>
                <button
                  type="button"
                  onClick={() => openSheet(rule)}
                  aria-label={`修改週期交易「${title}」`}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <CategoryBadge
                    color={transactionColor(
                      transactionFromRule(rule),
                      accountsById,
                      categoriesById,
                    )}
                    className="size-9"
                  >
                    {rule.template.type === "transfer" ? (
                      <Repeat className="size-4" aria-hidden />
                    ) : (
                      <CategoryIcon name={d.icon} className="size-4" />
                    )}
                  </CategoryBadge>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("truncate", ended && "text-muted-foreground")}>
                      {title}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {describeRecurrence(rule)}
                    </span>
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {ended ? "已結束" : `下次 ${formatNextDate(rule.nextDate)}`}・{d.accountLabel}
                    </span>
                  </span>
                  <Money
                    amount={rule.template.amount}
                    currency={d.currency}
                    tone={rule.template.type}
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
        <Plus /> 新增週期交易
      </Button>

      {lists && (
        <RecurringRuleSheet
          open={sheet.open}
          onOpenChange={(open) => setSheet((s) => ({ ...s, open }))}
          formKey={sheet.key}
          rule={sheet.rule}
          lists={lists}
        />
      )}
    </div>
  );
}

function formatNextDate(date: string): string {
  const d = dayjs(date);
  return d.year() === dayjs().year() ? d.format("M/D") : d.format("YYYY/M/D");
}
