"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Plus, ReceiptText } from "lucide-react";
import { AmountBar } from "@/components/AmountBar/AmountBar";
import { Money } from "@/components/Money/Money";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useHideAmounts } from "@/project-library/contexts/HideAmountsProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import {
  buildMonthlyLedger,
  formatMonthHeading,
  monthRange,
  type MonthlyLedger,
} from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, ID, Project } from "@/project-library/interface/ledger";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { BackupReminder } from "./BackupReminder";
import { BudgetAlerts } from "./BudgetAlerts";
import { HomeViewModeToggle } from "./HomeViewModeToggle";
import { MonthCalendar } from "./MonthCalendar";
import { useHomeViewMode } from "./useHomeViewMode";

interface LoadedMonth {
  month: string;
  ledger: MonthlyLedger;
  accountsById: Map<ID, Account>;
  categoriesById: Map<ID, Category>;
  projectsById: Map<ID, Project>;
}

/**
 * 首頁：每月明細（L01），可切換成日曆檢視（L03，MonthCalendar）。月份來自 LedgerUIStore（跨頁共用），
 * 資料變更（useLedgerRevision）或切換月份時重新查詢當月交易。
 * 加總換算成主幣別（T13）：外幣收支用記帳時存在交易上的 baseAmount；缺匯率的舊外幣交易照常列出但不計入。
 */
export function TransactionsHome() {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);
  const setMonth = useLedgerUIStore((s) => s.setMonth);
  const openTransactionForm = useTransactionForm();
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<LoadedMonth>();

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      source.listTransactions(monthRange(month)),
    ])
      .then(([accounts, categories, projects, transactions]) => {
        if (cancelled) return;
        setLoaded({
          month,
          ledger: buildMonthlyLedger(transactions, accounts, appConfig.defaultCurrency),
          accountsById: new Map(accounts.map((a) => [a.id, a])),
          categoriesById: new Map(categories.map((c) => [c.id, c])),
          projectsById: new Map(projects.map((p) => [p.id, p]))
        });
      })
      .catch((e: unknown) => console.error("讀取本月明細失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  // 切換月份時舊月份的資料不顯示，避免標題與內容對不上；IndexedDB 查詢很快，不另做載入動畫
  const current = loaded?.month === month ? loaded : undefined;
  const summary = current?.ledger.summary;
  const currency = appConfig.defaultCurrency;
  const { hidden } = useHideAmounts();
  const { income = 0, expense = 0, net = 0 } = summary ?? {};
  // 三條進度條共用同一個滿格值，長度才能互相比較
  const barMax = Math.max(income, expense, Math.abs(net));
  const thisMonth = dayjs().format("YYYY-MM");
  const [viewMode, setViewMode] = useHomeViewMode();

  return (
    <div className="space-y-4 p-4">
      <BackupReminder />
      <BudgetAlerts />
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label="上個月" onClick={() => shiftMonth(-1)}>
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
        <Button variant="ghost" size="icon" aria-label="下個月" onClick={() => shiftMonth(1)}>
          <ChevronRight />
        </Button>
      </div>

      <section aria-label="本月收支" className="space-y-3 rounded-xl border bg-card p-3">
        <AmountBar label="收入" value={income} max={barMax} barClassName="bg-income">
          <Money amount={income} currency={currency} tone="income" />
        </AmountBar>
        <AmountBar label="支出" value={expense} max={barMax} barClassName="bg-expense">
          <Money amount={expense} currency={currency} tone="expense" />
        </AmountBar>
        <AmountBar
          label="結餘"
          value={Math.abs(net)}
          max={barMax}
          // 隱藏金額時不用紅色，避免洩漏正負（同 <Money tone="signed">）
          barClassName={!hidden && net < 0 ? "bg-destructive" : "bg-primary/60"}
        >
          <Money amount={net} currency={currency} tone="signed" />
        </AmountBar>
        <p className="text-center text-xs text-muted-foreground">
          轉帳不計入收支
          {current?.ledger.missingRateCount
            ? `・${current.ledger.missingRateCount} 筆外幣交易缺匯率未計入（點該筆補填匯率）`
            : ""}
        </p>
      </section>

      {current && (
        <div className="flex min-h-8 items-center">
          <HomeViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      )}

      {current && viewMode === "calendar" && (
        <MonthCalendar
          month={month}
          ledger={current.ledger}
          accountsById={current.accountsById}
          categoriesById={current.categoriesById}
          projectsById={current.projectsById}
        />
      )}

      {current &&
        viewMode === "list" &&
        (current.ledger.count === 0 ? (
          <EmptyMonth onAdd={() => openTransactionForm()} />
        ) : (
          <DailyTransactionList
            groups={current.ledger.groups}
            accountsById={current.accountsById}
            categoriesById={current.categoriesById}
            projectsById={current.projectsById}
          />
        ))}
    </div>
  );
}

function EmptyMonth({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
      <ReceiptText className="size-8 text-muted-foreground" aria-hidden />
      <p className="text-sm text-muted-foreground">這個月還沒有交易</p>
      <Button onClick={onAdd}>
        <Plus /> 記一筆
      </Button>
    </div>
  );
}
