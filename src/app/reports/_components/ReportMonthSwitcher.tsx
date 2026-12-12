"use client";

import dayjs from "dayjs";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { formatMonthHeading } from "@/project-library/dataTransfer/dailyGroups";

/**
 * 報表頁的月份切換。月份存在 LedgerUIStore，跟首頁共用：在報表切到 11 月，回首頁也是 11 月。
 * 外觀與首頁（TransactionsHome）的切換列相同；第 7 波不能動首頁，所以先在這裡另寫一份，
 * 之後再抽到 components/ 讓兩頁共用。
 */
export function ReportMonthSwitcher() {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);
  const setMonth = useLedgerUIStore((s) => s.setMonth);
  const thisMonth = dayjs().format("YYYY-MM");

  return (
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
  );
}
