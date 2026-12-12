"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";
import { Button } from "@/libs/design-system/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/libs/design-system/components/card";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { formatAmount } from "@/project-library/dataTransfer/money";
import {
  sumIncomeExpense,
  type IncomeExpenseSummary,
} from "@/project-library/dataTransfer/transactions";

/**
 * 明細列表（L01）之前的暫時首頁：月份切換 + 本月收支。
 * 只加總主幣別帳戶的交易，外幣換算等 T13。
 */
export function TransactionsHome() {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);
  const openTransactionForm = useTransactionForm();
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [summary, setSummary] = useState<IncomeExpenseSummary & { count: number }>();

  useEffect(() => {
    let cancelled = false;
    const start = dayjs(`${month}-01`);
    Promise.all([
      source.listAccounts(),
      source.listTransactions({
        from: start.format("YYYY-MM-DD"),
        to: start.endOf("month").format("YYYY-MM-DD"),
      }),
    ])
      .then(([accounts, transactions]) => {
        const mainCurrency = new Set(
          accounts.filter((a) => a.currency === appConfig.defaultCurrency).map((a) => a.id),
        );
        const inMain = transactions.filter((tx) => mainCurrency.has(tx.accountId));
        if (!cancelled) setSummary({ ...sumIncomeExpense(inMain), count: transactions.length });
      })
      .catch((e: unknown) => console.error("讀取本月收支失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label="上個月" onClick={() => shiftMonth(-1)}>
          <ChevronLeft />
        </Button>
        <span className="font-medium tabular-nums">{month}</span>
        <Button variant="ghost" size="icon" aria-label="下個月" onClick={() => shiftMonth(1)}>
          <ChevronRight />
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardDescription>本月支出</CardDescription>
          <CardTitle className="text-3xl tabular-nums">
            {formatAmount(summary?.expense ?? 0, appConfig.defaultCurrency)}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          <p className="tabular-nums">
            收入 {formatAmount(summary?.income ?? 0, appConfig.defaultCurrency)}・結餘{" "}
            {formatAmount(summary?.net ?? 0, appConfig.defaultCurrency)}
          </p>
          <p>
            {summary?.count
              ? `本月 ${summary.count} 筆交易（轉帳不計入收支）。明細列表即將加入。`
              : "還沒有交易，按下方「＋」記第一筆。"}
          </p>
        </CardContent>
      </Card>

      <Button className="w-full" size="lg" onClick={() => openTransactionForm()}>
        <Plus /> 記一筆
      </Button>
    </div>
  );
}
