"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { Money } from "@/components/Money/Money";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  autopayReminders,
  hasActiveAutopay,
  type AutopayReminder as Reminder,
} from "@/project-library/dataTransfer/cardAutopay";
import { formatMonthHeading } from "@/project-library/dataTransfer/dailyGroups";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { ISODate } from "@/project-library/interface/ledger";

function shortDate(date: ISODate): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/**
 * 首頁自動扣繳提醒：設了自動扣繳的卡，最近一期已到繳款日卻沒有自動繳款的原因
 * （還沒對帳完、扣款帳戶失效）。對完帳或改好扣款帳戶後就會自動繳款，提醒跟著消失。
 * 每次資料變更即時重算，不另存狀態；規則見 dataTransfer/cardAutopay.ts。
 */
export function AutopayReminder() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [reminders, setReminders] = useState<Reminder[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const accounts = await source.listAccounts();
      const cardIds = accounts.filter(hasActiveAutopay).map((a) => a.id);
      if (cardIds.length === 0) return [];
      const transactions = await source.listTransactions({ accountIds: cardIds });
      return autopayReminders(accounts, transactions, todayISO());
    })()
      .then((next) => {
        if (!cancelled) setReminders(next);
      })
      .catch((e: unknown) => console.error("讀取自動扣繳狀態失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  if (reminders.length === 0) return null;

  return (
    <section
      aria-label="自動扣繳提醒"
      className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3"
    >
      <ul className="space-y-2 text-sm">
        {reminders.map(({ card, evaluation }) => (
          <li key={card.id} className="flex gap-3">
            <CreditCard
              className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden
            />
            <Link
              href={`/accounts/detail?id=${encodeURIComponent(card.id)}&month=${evaluation.month}`}
              className="min-w-0 flex-1 underline-offset-2 hover:underline"
            >
              <span className="font-medium">
                {card.name}・{formatMonthHeading(evaluation.month)}帳單
              </span>{" "}
              <Money amount={evaluation.unpaid} currency={card.currency} />
              {evaluation.kind === "needs-reconcile" ? (
                <>
                  ：還有 {evaluation.unreconciledCount} 筆未對帳，對完帳後自動繳款（繳款日{" "}
                  {shortDate(evaluation.dueDate)}）
                </>
              ) : (
                <>：扣款帳戶已失效，沒有自動繳款（繳款日 {shortDate(evaluation.dueDate)}）</>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
