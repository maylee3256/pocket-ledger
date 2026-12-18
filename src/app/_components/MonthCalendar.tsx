"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Money } from "@/components/Money/Money";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useAmountFormatter } from "@/project-library/contexts/HideAmountsProvider";
import {
  buildMonthGrid,
  dailyExpenseByDate,
  weekdayLabels,
  WEEK_STARTS_ON,
} from "@/project-library/dataTransfer/calendar";
import {
  formatDayHeading,
  type MonthKey,
  type MonthlyLedger,
} from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, Project, ID, ISODate } from "@/project-library/interface/ledger";

export interface MonthCalendarProps {
  month: MonthKey;
  ledger: MonthlyLedger;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
}

/**
 * 首頁的月曆（L03）：每格顯示當日支出（主幣別，與列表的日小計同一套算法），
 * 點日期在下方用共用的 DailyTransactionList 列出當日交易，點一下編輯、左滑刪除都照舊。
 * 格子排法在 dataTransfer/calendar.ts（有月初月底、跨年、閏年的測試），這裡只負責畫。
 */
export function MonthCalendar({
  month,
  ledger,
  accountsById,
  categoriesById,
  projectsById,
}: MonthCalendarProps) {
  const amountText = useAmountFormatter();
  const today = dayjs().format("YYYY-MM-DD");
  // 選取的日期跟著月份走：切到別的月份就換成該月的預設（本月是今天，其他月份先不選）
  const [picked, setPicked] = useState<{ month: MonthKey; date: ISODate }>();
  const selected =
    picked?.month === month ? picked.date : today.startsWith(month) ? today : undefined;

  const weeks = buildMonthGrid(month, WEEK_STARTS_ON);
  const expenses = dailyExpenseByDate(ledger.groups);
  const groupsByDate = new Map(ledger.groups.map((g) => [g.date, g]));
  const selectedGroup = selected ? groupsByDate.get(selected) : undefined;
  const currency = appConfig.defaultCurrency;

  return (
    <div className="space-y-4">
      <section aria-label="月曆" className="rounded-xl border bg-card p-1.5">
        <div
          className="grid grid-cols-7 pb-1 text-center text-xs text-muted-foreground"
          aria-hidden
        >
          {weekdayLabels(WEEK_STARTS_ON).map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {weeks.flat().map((cell) => {
            if (!cell.inMonth) return <span key={cell.date} aria-hidden />;
            const expense = expenses.get(cell.date);
            const hasTransactions = groupsByDate.has(cell.date);
            const isSelected = cell.date === selected;
            const isToday = cell.date === today;
            const label = `${formatDayHeading(cell.date)}${
              expense ? `，支出 ${amountText(expense, currency)}` : ""
            }${hasTransactions ? "" : "，沒有交易"}`;
            return (
              <button
                key={cell.date}
                type="button"
                aria-label={label}
                aria-pressed={isSelected}
                onClick={() => setPicked({ month, date: cell.date })}
                className={cn(
                  // min-w-0 + 固定高度：390 寬時每格約 50px，金額再長也只會截斷、不撐開格子
                  "flex h-12 min-w-0 touch-manipulation flex-col items-center justify-start gap-0.5 rounded-lg pt-1 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted",
                  isSelected && "bg-primary/10",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-xs tabular-nums",
                    isToday && "bg-primary font-semibold text-primary-foreground",
                    !isToday && isSelected && "font-semibold text-primary",
                  )}
                >
                  {cell.day}
                </span>
                {expense ? (
                  <Money
                    amount={expense}
                    currency={currency}
                    compact
                    tone="expense"
                    // 格子太窄，支出顏色已表示方向，不另加負號
                    flow="none"
                    className="block max-w-full truncate px-0.5 text-[10px] leading-tight"
                  />
                ) : (
                  hasTransactions && (
                    // 只有收入或轉帳的日子：小圓點提示「這天有交易」
                    <span className="mt-1 size-1 rounded-full bg-muted-foreground/60" aria-hidden />
                  )
                )}
              </button>
            );
          })}
        </div>
      </section>

      {selected ? (
        selectedGroup ? (
          <DailyTransactionList
            groups={[selectedGroup]}
            accountsById={accountsById}
            categoriesById={categoriesById}
            projectsById={projectsById}
          />
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {formatDayHeading(selected)}沒有交易
          </p>
        )
      ) : (
        <p className="text-center text-sm text-muted-foreground">點日期查看當日交易</p>
      )}
    </div>
  );
}
