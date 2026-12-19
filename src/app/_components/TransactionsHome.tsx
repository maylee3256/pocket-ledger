"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Money } from "@/components/Money/Money";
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
import type { Account, Category, ID, Project } from "@/project-library/interface/ledger";
import { AutopayReminder } from "./AutopayReminder";
import { BackupReminder } from "./BackupReminder";
import { BudgetAlerts } from "./BudgetAlerts";
import { MonthCalendar } from "./MonthCalendar";

interface LoadedMonth {
  month: string;
  ledger: MonthlyLedger;
  accountsById: Map<ID, Account>;
  categoriesById: Map<ID, Category>;
  projectsById: Map<ID, Project>;
}

/**
 * 首頁：每月明細（L01）。上方月曆（L03，MonthCalendar），下方列出選取日期的交易；本月收支以一行文字列出（排版同帳戶頁）。
 * 月份來自 LedgerUIStore（跨頁共用），
 * 資料變更（useLedgerRevision）或切換月份時重新查詢當月交易。
 * 加總換算成主幣別（T13）：外幣收支用記帳時存在交易上的 baseAmount；缺匯率的舊外幣交易照常列出但不計入。
 */
export function TransactionsHome() {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);
  const setMonth = useLedgerUIStore((s) => s.setMonth);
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
          projectsById: new Map(projects.map((p) => [p.id, p])),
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
  const { income = 0, expense = 0, net = 0 } = summary ?? {};
  const thisMonth = dayjs().format("YYYY-MM");

  return (
    <div className="space-y-4 p-4">
      <BackupReminder />
      <BudgetAlerts />
      <AutopayReminder />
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

      <div className="space-y-1">
        <p aria-label="本月收支" className="flex flex-wrap justify-center gap-x-4 text-sm">
          <span>
            收入 <Money amount={income} currency={currency} tone="income" />
          </span>
          <span>
            支出 <Money amount={expense} currency={currency} tone="expense" />
          </span>
          <span>
            結餘 <Money amount={net} currency={currency} tone="signed" />
          </span>
        </p>
        {current?.ledger.missingRateCount ? (
          <p className="text-center text-xs text-muted-foreground">
            {current.ledger.missingRateCount} 筆外幣交易缺匯率未計入（點該筆補填匯率）
          </p>
        ) : null}
      </div>

      {current && (
        <MonthCalendar
          month={month}
          ledger={current.ledger}
          accountsById={current.accountsById}
          categoriesById={current.categoriesById}
          projectsById={current.projectsById}
        />
      )}
    </div>
  );
}
