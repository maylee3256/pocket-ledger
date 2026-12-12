"use client";

import { useEffect, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import { CheckSquare, ChevronLeft, ChevronRight, Plus, ReceiptText } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import {
  buildMonthlyLedger,
  formatMonthHeading,
  monthRange,
  type MonthlyLedger,
} from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, ID } from "@/project-library/interface/ledger";
import { BatchEditBar } from "@/components/TransactionList/BatchEditBar";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { useTransactionSelection } from "@/components/TransactionList/useTransactionSelection";
import { BackupReminder } from "./BackupReminder";
import { BudgetAlerts } from "./BudgetAlerts";
import { HomeViewModeToggle } from "./HomeViewModeToggle";
import { MonthCalendar } from "./MonthCalendar";
import { useHomeViewMode, type HomeViewMode } from "./useHomeViewMode";

interface LoadedMonth {
  month: string;
  ledger: MonthlyLedger;
  accountsById: Map<ID, Account>;
  categoriesById: Map<ID, Category>;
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
      source.listTransactions(monthRange(month)),
    ])
      .then(([accounts, categories, transactions]) => {
        if (cancelled) return;
        setLoaded({
          month,
          ledger: buildMonthlyLedger(transactions, accounts, appConfig.defaultCurrency),
          accountsById: new Map(accounts.map((a) => [a.id, a])),
          categoriesById: new Map(categories.map((c) => [c.id, c])),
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
  const thisMonth = dayjs().format("YYYY-MM");
  // L05 選取模式：切換月份就清空選取，只能批次編輯畫面上這個月的交易
  const visible = current?.ledger.groups.flatMap((g) => g.transactions) ?? [];
  const selection = useTransactionSelection(month, visible);
  // L03 列表／日曆：日曆檢視不提供選取模式，切換時先離開選取，避免看不到的交易還被選著
  const [viewMode, setViewMode] = useHomeViewMode();
  const changeViewMode = (mode: HomeViewMode) => {
    selection.exit();
    setViewMode(mode);
  };
  const selecting = selection.active && viewMode === "list";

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

      <section
        aria-label="本月收支"
        className="grid grid-cols-3 gap-2 rounded-xl border bg-card p-3"
      >
        <SummaryItem label="收入">
          <Money amount={summary?.income ?? 0} currency={currency} tone="income" />
        </SummaryItem>
        <SummaryItem label="支出">
          <Money amount={summary?.expense ?? 0} currency={currency} tone="expense" />
        </SummaryItem>
        <SummaryItem label="結餘">
          <Money amount={summary?.net ?? 0} currency={currency} tone="signed" />
        </SummaryItem>
        <p className="col-span-3 text-center text-xs text-muted-foreground">
          轉帳不計入收支
          {current?.ledger.missingRateCount
            ? `・${current.ledger.missingRateCount} 筆外幣交易缺匯率未計入（點該筆補填匯率）`
            : ""}
        </p>
      </section>

      {current && (
        <div className="flex min-h-8 items-center justify-between">
          <HomeViewModeToggle value={viewMode} onChange={changeViewMode} />
          {viewMode === "list" && !selection.active && current.ledger.count > 0 && (
            <Button variant="ghost" size="sm" className="text-primary" onClick={selection.enter}>
              <CheckSquare /> 選取
            </Button>
          )}
        </div>
      )}

      {current && viewMode === "calendar" && (
        <MonthCalendar
          month={month}
          ledger={current.ledger}
          accountsById={current.accountsById}
          categoriesById={current.categoriesById}
        />
      )}

      {current &&
        viewMode === "list" &&
        (current.ledger.count === 0 ? (
          <EmptyMonth onAdd={() => openTransactionForm()} />
        ) : (
          <>
            <DailyTransactionList
              groups={current.ledger.groups}
              accountsById={current.accountsById}
              categoriesById={current.categoriesById}
              {...(selecting && {
                selectedIds: selection.selectedIds,
                onSelect: selection.toggle,
                onToggleDay: (group) => selection.toggleMany(group.transactions),
              })}
            />
          </>
        ))}

      {current && selecting && (
        <BatchEditBar
          selection={selection}
          transactions={visible}
          accounts={[...current.accountsById.values()]}
          categories={[...current.categoriesById.values()]}
          selectAllLabel="全選本月"
        />
      )}
    </div>
  );
}

function SummaryItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-base font-semibold">{children}</p>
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
