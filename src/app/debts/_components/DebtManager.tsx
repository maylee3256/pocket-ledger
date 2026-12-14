"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, HandCoins, Plus } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  DEBT_STATUS_LABELS,
  debtStatus,
  debtTotals,
  summarizeDebts,
  type DebtSummary,
} from "@/project-library/dataTransfer/debts";
import type { Account } from "@/project-library/interface/ledger";
import { CounterpartyFormDialog } from "./CounterpartyFormDialog";

interface Loaded {
  accounts: Account[];
  summaries: DebtSummary[];
}

/**
 * 應收應付列表（X03）：上方依幣別的應收、應付合計，下方每個對象的未結金額。
 * 點一列進對象頁記代墊、收款。規則都在 dataTransfer/debts.ts。
 */
export function DebtManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listAccounts(), source.listTransactions()])
      .then(([accounts, transactions]) => {
        if (!cancelled) setLoaded({ accounts, summaries: summarizeDebts(accounts, transactions) });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const visible = loaded?.summaries.filter((s) => !s.account.archived) ?? [];
  const open = visible.filter((s) => s.outstanding !== 0);
  const settled = visible.filter((s) => s.outstanding === 0);
  const archived = loaded?.summaries.filter((s) => s.account.archived) ?? [];
  const totals = loaded ? debtTotals(loaded.summaries, appConfig.defaultCurrency) : [];

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        代墊與收款。記成你的帳戶與對象之間的轉帳，不計入收支。也可以在記帳表單選「應收應付」直接記；收款時可銷帳，多收少收的差額另記一筆收支。
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取：{error}
        </p>
      )}

      {totals.length > 0 && (
        <section
          aria-label="應收應付合計"
          className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-4"
        >
          {totals.map((t) => (
            <dl key={t.currency} className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">
                  應收（對方欠我）{totals.length > 1 ? `・${t.currency}` : ""}
                </dt>
                <dd className="font-semibold tabular-nums">
                  <Money amount={t.receivable} currency={t.currency} tone="income" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  應付（我欠對方）{totals.length > 1 ? `・${t.currency}` : ""}
                </dt>
                <dd className="font-semibold tabular-nums">
                  <Money amount={t.payable} currency={t.currency} tone="expense" />
                </dd>
              </div>
            </dl>
          ))}
        </section>
      )}

      {!loaded ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : loaded.summaries.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <HandCoins className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有往來對象。先新增一個人或單位。</p>
        </div>
      ) : (
        <>
          {open.length > 0 && <DebtList label="未結清" summaries={open} />}
          {settled.length > 0 && <DebtList label="已結清" summaries={settled} />}
          {archived.length > 0 && <DebtList label="已封存" summaries={archived} />}
        </>
      )}

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setCreating(true)}
      >
        <Plus /> 新增對象
      </Button>

      {creating && loaded && (
        <CounterpartyFormDialog accounts={loaded.accounts} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}

function DebtList({ label, summaries }: { label: string; summaries: readonly DebtSummary[] }) {
  return (
    <section aria-label={label} className="space-y-2">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">{label}</h2>
      <ul className="divide-y rounded-lg border">
        {summaries.map(({ account, outstanding, count, lastDate }) => {
          const status = debtStatus(outstanding);
          const foreign = account.currency !== appConfig.defaultCurrency;
          return (
            <li key={account.id}>
              <Link
                href={`/debts/detail?id=${encodeURIComponent(account.id)}`}
                className="flex min-h-14 items-center gap-3 px-3 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate", account.archived && "text-muted-foreground")}>
                    {account.name}
                    {foreign && (
                      <span className="ml-1 text-xs text-muted-foreground">{account.currency}</span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[`${count} 筆`, lastDate && `最近 ${lastDate}`].filter(Boolean).join("・")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className="block text-xs text-muted-foreground">
                    {DEBT_STATUS_LABELS[status]}
                  </span>
                  {status !== "settled" && (
                    <Money
                      amount={Math.abs(outstanding)}
                      currency={account.currency}
                      tone={status === "receivable" ? "income" : "expense"}
                      className="font-medium"
                    />
                  )}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
