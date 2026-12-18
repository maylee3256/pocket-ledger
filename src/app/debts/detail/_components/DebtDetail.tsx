"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, HandCoins, ListChecks, Pencil, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { useToast } from "@/components/Toast/ToastProvider";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { useTransactionSelection } from "@/components/TransactionList/useTransactionSelection";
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
import {
  groupTransactionsByDay,
  type DailyGroup,
} from "@/project-library/dataTransfer/dailyGroups";
import {
  clearableDebtEntries,
  clearedGroups,
  counterpartyHistory,
  debtClearingNet,
  releaseDebtClearing,
  unclearedEntries,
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
import { DebtClearingDialog } from "./DebtClearingDialog";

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
 * X08：往來紀錄分「未銷帳」「已銷帳」；「勾選銷帳」選幾筆互相抵銷，剩下的金額記成收入或支出。
 */
export function DebtDetail() {
  const id = useSearchParams().get("id") ?? "";
  const { source, notifyChanged } = useLedgerSource();
  const { show } = useToast();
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

  // X08 勾選銷帳
  const open = useMemo(() => (current ? unclearedEntries(current.transactions) : []), [current]);
  const clearable = useMemo(
    () => (current ? clearableDebtEntries(id, current.transactions) : []),
    [current, id],
  );
  const clearableIds = new Set(clearable.map((t) => t.id));
  const cleared = useMemo(() => (current ? clearedGroups(current.transactions) : []), [current]);
  const selection = useTransactionSelection(id, clearable);
  const picked = clearable.filter((t) => selection.selectedIds.has(t.id));
  const pickedNet = debtClearingNet(id, picked).net;
  const [clearing, setClearing] = useState(false);

  async function releaseClearing(clearingId: ID) {
    try {
      const released = releaseDebtClearing(clearingId, await source.listTransactions());
      await source.saveTransactions(released.updated, { deleteIds: released.deleteIds });
      notifyChanged();
      show({ message: "已取消銷帳" });
    } catch (e) {
      console.error("取消銷帳失敗", e);
      show({ message: "取消銷帳失敗，資料沒有變更" });
    }
  }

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
  const listProps = {
    accountsById,
    categoriesById: new Map(current.categories.map((c) => [c.id, c])),
    projectsById: new Map(current.projects.map((p) => [p.id, p])),
    showYear,
    renderAmount: (tx: Transaction) =>
      tx.settlementForTransferId ? (
        <SettlementAmount tx={tx} currency={counterparty.currency} />
      ) : (
        <EntryAmount entry={ledger.byId.get(tx.id)} currency={counterparty.currency} />
      ),
  };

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
        <>
          <section aria-label="未銷帳" className="space-y-2">
            <div className="flex min-h-8 items-center gap-2 px-1">
              <h2 className="flex-1 text-sm font-semibold">
                {cleared.length > 0 ? "未銷帳" : "往來紀錄"}
              </h2>
              {!selection.active && clearable.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-primary"
                  onClick={selection.enter}
                >
                  <ListChecks /> 勾選銷帳
                </Button>
              )}
            </div>
            {open.length === 0 ? (
              <p className="px-1 text-sm text-muted-foreground">全部都銷帳了。</p>
            ) : (
              <DailyTransactionList
                {...listProps}
                groups={groupTransactionsByDay(open, () => false)}
                {...(selection.active
                  ? {
                      selectedIds: selection.selectedIds,
                      // 只有跟對象之間的轉帳能勾（舊的銷帳差額不行）
                      onSelect: (tx: Transaction) =>
                        clearableIds.has(tx.id) && selection.toggle(tx),
                      onToggleDay: (g: DailyGroup) =>
                        selection.toggleMany(g.transactions.filter((t) => clearableIds.has(t.id))),
                    }
                  : {})}
              />
            )}
          </section>

          {cleared.length > 0 && (
            <details className="group/cleared space-y-2">
              <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1 px-1 text-sm font-semibold">
                <ChevronRight
                  className="size-4 transition-transform group-open/cleared:rotate-90"
                  aria-hidden
                />
                已銷帳（{cleared.length} 次）
              </summary>
              <div className="space-y-2 pt-2">
                {cleared.map((g) => {
                  // 差額：這次勾選銷帳記的收支（id 同銷帳 id）
                  const diff = g.transactions.find((t) => t.id === g.id && t.type !== "transfer");
                  return (
                    // 每次銷帳各自收合，預設收起
                    <details key={g.id} className="group/clearing rounded-lg border">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
                        <ChevronRight
                          className="size-4 shrink-0 text-muted-foreground transition-transform group-open/clearing:rotate-90"
                          aria-hidden
                        />
                        <span className="flex-1">
                          {g.date} 銷帳・{g.count} 筆
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {diff ? (
                            <>
                              差額{diff.type === "income" ? "收入" : "支出"}{" "}
                              <Money
                                amount={diff.amount}
                                currency={counterparty.currency}
                                tone={diff.type === "income" ? "income" : "expense"}
                              />
                            </>
                          ) : (
                            "剛好抵銷"
                          )}
                        </span>
                      </summary>
                      <div className="space-y-1.5 border-t px-1 pt-1.5 pb-2">
                        <div className="flex justify-end px-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => void releaseClearing(g.id)}
                          >
                            <Undo2 /> 取消銷帳
                          </Button>
                        </div>
                        <DailyTransactionList
                          {...listProps}
                          groups={groupTransactionsByDay(g.transactions, () => false)}
                        />
                      </div>
                    </details>
                  );
                })}
              </div>
            </details>
          )}
        </>
      )}

      {selection.active && (
        <>
          {/* 操作列是 fixed，列表底部留出它的高度，最後一筆才點得到 */}
          <div aria-hidden className="h-16" />
          <div
            role="toolbar"
            aria-label="勾選銷帳"
            className="fixed inset-x-0 bottom-0 z-50 border-t bg-background pb-safe"
          >
            <div className="mx-auto max-w-md px-3 pt-1.5 pb-2">
              <div className="flex items-center gap-1">
                <p className="flex-1 text-sm" aria-live="polite">
                  <span className="font-medium">已選 {picked.length} 筆</span>
                  {picked.length > 0 && (
                    <span className="text-muted-foreground">
                      ・
                      {pickedNet === 0 ? (
                        "剛好抵銷"
                      ) : (
                        <>
                          {pickedNet > 0 ? "剩對方欠 " : "多收 "}
                          <Money amount={pickedNet} currency={counterparty.currency} />
                        </>
                      )}
                    </span>
                  )}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-primary"
                  onClick={() => selection.toggleMany(clearable)}
                >
                  {picked.length === clearable.length ? "全不選" : "全選"}
                </Button>
                <Button variant="ghost" size="sm" className="text-primary" onClick={selection.exit}>
                  完成
                </Button>
              </div>
              <Button
                size="lg"
                className="mt-1 w-full"
                disabled={picked.length === 0}
                onClick={() => setClearing(true)}
              >
                銷帳
              </Button>
            </div>
          </div>
        </>
      )}

      {clearing && (
        <DebtClearingDialog
          counterparty={counterparty}
          selected={picked}
          categories={current.categories}
          onClose={() => setClearing(false)}
          onDone={() => {
            setClearing(false);
            selection.exit();
          }}
        />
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
      <PageHeader title={title} backHref="/debts" backLabel="返回應收應付" actions={actions} />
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
        flow={income ? "in" : "out"}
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
      <Money amount={delta} currency={currency} className="font-medium" />
      <span className="text-xs text-muted-foreground">
        {status === "settled" ? (
          "結清"
        ) : (
          <>
            {status === "receivable" ? "欠我 " : "我欠 "}
            <Money amount={balanceAfter} currency={currency} />
          </>
        )}
      </span>
    </span>
  );
}
