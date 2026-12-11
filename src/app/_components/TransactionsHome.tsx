"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/libs/design-system/components/card";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import { formatAmount } from "@/project-library/dataTransfer/money";

/** 骨架階段的占位畫面：月份切換示範 zustand store，金額示範 money.ts */
export function TransactionsHome() {
  const month = useLedgerUIStore((s) => s.month);
  const shiftMonth = useLedgerUIStore((s) => s.shiftMonth);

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
          <CardTitle className="text-3xl tabular-nums">{formatAmount(0)}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          還沒有交易。記帳功能會在 1.5 加入。
        </CardContent>
      </Card>

      <Button className="w-full" size="lg" disabled>
        <Plus /> 記一筆
      </Button>
    </div>
  );
}
