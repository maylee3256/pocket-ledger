"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import dayjs from "dayjs";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  budgetAlertKey,
  budgetAlerts,
  undismissedBudgetAlerts,
  type BudgetStatus,
} from "@/project-library/dataTransfer/budgets";
import {
  dismissBudgetAlerts,
  parseDismissedBudgetAlerts,
  readDismissedBudgetAlertsRaw,
  subscribeDismissedBudgetAlerts,
} from "@/project-library/fetcher/budgetAlertDismissal";
import { loadBudgetStatuses } from "@/project-library/fetcher/budgetStatus";

/**
 * X05 首頁預算提示：本月（今天所在的月份，不跟著首頁切換的月份）接近或超過上限的預算。
 * 開啟結轉（X06）的預算用「上限 + 結轉」的額度判斷。「知道了」只隱藏目前這幾個提示；同一個預算從接近變成超支、或下個月又接近時會再出現。
 * 規則見 dataTransfer/budgets.ts。
 */
export function BudgetAlerts() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const month = useCurrentMonth();
  const dismissedRaw = useSyncExternalStore(
    subscribeDismissedBudgetAlerts,
    readDismissedBudgetAlertsRaw,
    () => null,
  );
  const [loaded, setLoaded] = useState<{ month: string; alerts: BudgetStatus[] }>();

  useEffect(() => {
    if (!month) return;
    let cancelled = false;
    loadBudgetStatuses(source, month, appConfig.defaultCurrency)
      .then((statuses) => {
        if (!cancelled) setLoaded({ month, alerts: budgetAlerts(statuses) });
      })
      .catch((e: unknown) => console.error("讀取預算失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision, month]);

  if (!loaded || loaded.month !== month) return null;
  const dismissed = new Set(parseDismissedBudgetAlerts(dismissedRaw));
  const alerts = undismissedBudgetAlerts(loaded.alerts, loaded.month, dismissed);
  if (alerts.length === 0) return null;
  const anyOver = alerts.some((a) => a.level === "over");
  const currency = appConfig.defaultCurrency;

  return (
    <section
      aria-label="預算提示"
      className={cn(
        "space-y-2 rounded-xl border p-3",
        anyOver ? "border-destructive/40 bg-destructive/5" : "border-amber-500/40 bg-amber-500/5",
      )}
    >
      <div className="flex gap-3">
        <TriangleAlert
          className={cn(
            "mt-0.5 size-5 shrink-0",
            anyOver ? "text-destructive" : "text-amber-600 dark:text-amber-400",
          )}
          aria-hidden
        />
        <ul className="min-w-0 flex-1 space-y-1 text-sm">
          {alerts.map((a) => (
            <li key={a.budget.id}>
              <span className="font-medium">{a.budget.name}</span>
              {a.level === "over" ? (
                <>
                  {" "}
                  已超支 <Money amount={-a.remaining} currency={currency} />
                </>
              ) : (
                <>
                  {" "}
                  已用 {a.percent}%，剩 <Money amount={a.remaining} currency={currency} />
                </>
              )}
              {/* X06：額度含結轉時註明，數字才對得上預算頁的上限 */}
              {a.carryOver !== 0 && (
                <span className="text-muted-foreground">
                  （含{a.carryOver > 0 ? "上月剩餘" : "上月超支"}）
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => dismissBudgetAlerts(alerts.map((a) => budgetAlertKey(a, loaded.month)))}
        >
          知道了
        </Button>
        <Button size="sm" variant="outline" asChild>
          <Link href="/budgets">查看預算</Link>
        </Button>
      </div>
    </section>
  );
}

/** 今天所在的月份；掛載後才有值，回到前景時更新（App 可能整晚停在背景、隔月才打開） */
function useCurrentMonth(): string | null {
  const [month, setMonth] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setMonth(dayjs().format("YYYY-MM"));
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    const first = window.setTimeout(tick, 0);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return month;
}
