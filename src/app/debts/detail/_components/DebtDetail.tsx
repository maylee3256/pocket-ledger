"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, HandCoins, Pencil } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { Button } from "@/libs/design-system/components/button";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { isDebtAccount } from "@/project-library/dataTransfer/accounts";
import {
  buildAccountLedger,
  type AccountLedgerEntry,
} from "@/project-library/dataTransfer/accountLedger";
import { groupTransactionsByDay } from "@/project-library/dataTransfer/dailyGroups";
import {
  counterpartyHistory,
  DEBT_STATUS_LABELS,
  debtActionOption,
  debtStatus,
  suggestedDebtActions,
} from "@/project-library/dataTransfer/debts";
import type {
  Account,
  Category,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";
import { CounterpartyFormDialog } from "../../_components/CounterpartyFormDialog";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";

interface Loaded {
  id: ID;
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  transactions: Transaction[];
}

/**
 * 往來對象頁（X03）：未結金額、四個動作按鈕（依目前狀態排序），下方是往來紀錄，
 * 每筆右側是「這筆之後的未結金額」（A06 的 buildAccountLedger，對象帳戶的餘額就是未結金額）。
 * 點一筆用一般記帳表單修改、左滑刪除。
 */
export function DebtDetail() {
  const id = useSearchParams().get("id") ?? "";
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [loadError, setLoadError] = useState<string>();
  const openTransactionForm = useTransactionForm();
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      // X07：銷帳差額記在一般帳戶上，用對象的帳戶查不到，要整批讀出來挑
      source.listTransactions(),
    ])
      .then(([accounts, categories, projects, transactions]) => {
        const history = counterpartyHistory(id, transactions);
        if (!cancelled) setLoaded({ id, accounts, categories, projects, transactions: history });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "讀取失敗");
      });
    return () => {
      cancelled = true;
    };
  }, [source, revision, id]);

  const current = loaded?.id === id ? loaded : undefined;
  const counterparty = current?.accounts.find((a) => a.id === id);
  const ledger = useMemo(
    () =>
      counterparty && current ? buildAccountLedger(counterparty, current.transactions) : undefined,
    [counterparty, current],
  );

  if (loadError) {
    return (
      <Shell title="應收應付">
        <p role="alert" className="text-sm text-destructive">
          無法讀取：{loadError}
        </p>
      </Shell>
    );
  }
  if (!id || (current && (!counterparty || !isDebtAccount(counterparty)))) {
    return (
      <Shell title="應收應付">
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <p className="text-sm text-muted-foreground">找不到這個對象，可能連結有誤。</p>
          <Button asChild variant="outline">
            <Link href="/debts">回應收應付</Link>
          </Button>
        </div>
      </Shell>
    );
  }
  if (!current || !counterparty || !ledger) return <Shell title="應收應付" />;

  const outstanding = ledger.finalBalance;
  const status = debtStatus(outstanding);
  const suggested = suggestedDebtActions(outstanding);
  const accountsById = new Map(current.accounts.map((a) => [a.id, a]));
  const thisYear = String(new Date().getFullYear());
  const showYear = current.transactions.some((t) => !t.date.startsWith(thisYear));

  return (
    <Shell
      title={counterparty.name}
      actions={
        <Button variant="ghost" size="icon" aria-label="編輯對象" onClick={() => setEditing(true)}>
          <Pencil />
        </Button>
      }
    >
      <section
        aria-label="未結金額"
        className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
      >
        <div>
          <p className="text-xs text-muted-foreground">
            {DEBT_STATUS_LABELS[status]}
            {counterparty.archived ? "・已封存" : ""}
          </p>
          <Money
            amount={Math.abs(outstanding)}
            currency={counterparty.currency}
            tone={status === "receivable" ? "income" : status === "payable" ? "expense" : "plain"}
            className="block text-2xl font-semibold"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {suggested.map((a, i) => (
            <Button
              key={a}
              variant={i < 1 && status !== "settled" ? "default" : "outline"}
              className="h-10"
              // X07：用記帳表單的「應收應付」模式記，收款／還款可以銷帳
              onClick={() =>
                openTransactionForm({ debt: { counterpartyId: counterparty.id, action: a } })
              }
            >
              {debtActionOption(a).label}
            </Button>
          ))}
        </div>
      </section>

      {current.transactions.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <HandCoins className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有往來紀錄。</p>
        </div>
      ) : (
        <section aria-label="往來紀錄" className="space-y-2">
          <h2 className="px-1 text-sm font-semibold">往來紀錄</h2>
          <DailyTransactionList
            // 借還款不計入收支，這裡只看往來，不顯示日小計
            groups={groupTransactionsByDay(current.transactions, () => false)}
            accountsById={accountsById}
            categoriesById={new Map(current.categories.map((c) => [c.id, c]))}
            projectsById={new Map(current.projects.map((p) => [p.id, p]))}
            showYear={showYear}
            renderAmount={(tx) =>
              tx.settlementForTransferId ? (
                <SettlementAmount tx={tx} currency={counterparty.currency} />
              ) : (
                <EntryAmount entry={ledger.byId.get(tx.id)} currency={counterparty.currency} />
              )
            }
          />
        </section>
      )}

      {editing && (
        <CounterpartyFormDialog
          counterparty={counterparty}
          accounts={current.accounts}
          onClose={() => setEditing(false)}
        />
      )}
    </Shell>
  );
}

function Shell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <>
            {actions}
            <Button variant="ghost" size="sm" asChild>
              <Link href="/debts">
                <ChevronLeft /> 應收應付
              </Link>
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-4">{children}</div>
    </>
  );
}

/** X07 銷帳差額那一列的右側：收入或支出金額；它不改變未結金額，所以不顯示餘額 */
function SettlementAmount({ tx, currency }: { tx: Transaction; currency: string }) {
  const income = tx.type === "income";
  return (
    <span className="flex shrink-0 flex-col items-end">
      <Money
        amount={tx.amount}
        currency={currency}
        tone={income ? "income" : "expense"}
        className="font-medium"
      />
      <span className="text-xs text-muted-foreground">{income ? "收入" : "支出"}</span>
    </span>
  );
}

/**
 * 每列右側：對方欠我的變化（代墊、收款等，從「對方欠我」的角度帶正負號）與這筆之後的未結金額。
 * 對象帳戶的 delta 正＝對方多欠我，跟帳戶明細的正負一致。
 */
function EntryAmount({
  entry,
  currency,
}: {
  entry: AccountLedgerEntry | undefined;
  currency: string;
}) {
  if (!entry) return null;
  const { delta, balanceAfter } = entry;
  const status = debtStatus(balanceAfter);
  return (
    <span className="flex shrink-0 flex-col items-end">
      <Money amount={delta} currency={currency} showPlus className="font-medium" />
      <span className="text-xs text-muted-foreground">
        {status === "settled" ? (
          "結清"
        ) : (
          <>
            {status === "receivable" ? "欠我 " : "我欠 "}
            <Money amount={Math.abs(balanceAfter)} currency={currency} />
          </>
        )}
      </span>
    </span>
  );
}
