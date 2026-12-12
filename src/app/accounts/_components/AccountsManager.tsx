"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronRight, Plus, ReceiptText } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  accountTypeLabel,
  changedSortOrders,
  groupAccounts,
  moveAccount,
  nextSortOrder,
} from "@/project-library/dataTransfer/accounts";
import { accountBalances } from "@/project-library/dataTransfer/balance";
import { netWorthSummary } from "@/project-library/dataTransfer/netWorth";
import type { Account, ID, Transaction } from "@/project-library/interface/ledger";
import { AccountFormSheet } from "./AccountFormSheet";
import { NetWorthOverview } from "./NetWorthOverview";

interface LedgerData {
  accounts: Account[];
  transactions: Transaction[];
}

type FormState = { mode: "closed" } | { mode: "create"; id: ID } | { mode: "edit"; id: ID };

function newAccountId(): ID {
  return crypto.randomUUID();
}

/** 帳戶頁：列出帳戶與目前餘額，可新增、修改、封存、排序 */
export function AccountsManager() {
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [data, setData] = useState<LedgerData>();
  const [loadError, setLoadError] = useState<string>();
  const [form, setForm] = useState<FormState>({ mode: "closed" });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listAccounts(), source.listTransactions()])
      .then(([accounts, transactions]) => {
        if (!cancelled) setData({ accounts, transactions });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "讀取失敗");
      });
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const accounts = useMemo(() => data?.accounts ?? [], [data]);
  const { active, archived } = useMemo(() => groupAccounts(accounts), [accounts]);
  const balances = useMemo(
    () => accountBalances(accounts, data?.transactions ?? []),
    [accounts, data],
  );
  const netWorth = useMemo(
    () => netWorthSummary(accounts, balances, appConfig.defaultCurrency),
    [accounts, balances],
  );

  const editing = form.mode === "edit" ? accounts.find((a) => a.id === form.id) : undefined;
  const newBase = {
    id: form.mode === "create" ? form.id : "",
    sortOrder: nextSortOrder(accounts),
  };

  function openCreate() {
    setForm({ mode: "create", id: newAccountId() });
    setSheetOpen(true);
  }

  function openEdit(id: ID) {
    setForm({ mode: "edit", id });
    setSheetOpen(true);
  }

  async function save(account: Account) {
    await source.saveAccount(account);
    setSheetOpen(false);
    notifyChanged();
  }

  async function toggleArchive(account: Account) {
    // 移到另一組的最後面，排序才不會插進別的帳戶中間
    await source.saveAccount({
      ...account,
      archived: !account.archived,
      sortOrder: nextSortOrder(accounts),
    });
    setSheetOpen(false);
    notifyChanged();
  }

  async function move(id: ID, direction: "up" | "down") {
    if (!data || moving) return;
    const reordered = moveAccount(accounts, id, direction);
    const changed = changedSortOrders(accounts, reordered);
    if (changed.length === 0) return;
    // 先更新畫面，連按時順序才不會跳回去；寫入完成後再通知重新查詢
    setData({ ...data, accounts: reordered });
    setMoving(true);
    try {
      await Promise.all(changed.map((a) => source.saveAccount(a)));
    } finally {
      setMoving(false);
      notifyChanged();
    }
  }

  return (
    <>
      <PageHeader
        title="帳戶"
        actions={
          <Button size="sm" className="h-9 px-3" onClick={openCreate} disabled={!data}>
            <Plus /> 新增
          </Button>
        }
      />

      <div className="space-y-6 p-4">
        {loadError && (
          <p role="alert" className="text-sm text-destructive">
            無法讀取帳戶：{loadError}
          </p>
        )}

        {data && accounts.length > 0 && <NetWorthOverview summary={netWorth} />}

        {data && active.length === 0 && (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            還沒有帳戶。按右上角「新增」建立第一個帳戶。
          </div>
        )}

        {active.length > 0 && (
          <ul aria-label="使用中的帳戶" className="divide-y overflow-hidden rounded-xl border">
            {active.map((account, index) => (
              <AccountRow
                key={account.id}
                account={account}
                balance={balances.get(account.id) ?? account.initialBalance}
                onEdit={() => openEdit(account.id)}
              >
                <div className="flex shrink-0 flex-col">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`上移 ${account.name}`}
                    disabled={index === 0 || moving}
                    onClick={() => void move(account.id, "up")}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`下移 ${account.name}`}
                    disabled={index === active.length - 1 || moving}
                    onClick={() => void move(account.id, "down")}
                  >
                    <ArrowDown />
                  </Button>
                </div>
              </AccountRow>
            ))}
          </ul>
        )}

        {archived.length > 0 && (
          <section aria-labelledby="archived-heading" className="space-y-2">
            <h2 id="archived-heading" className="px-1 text-sm font-medium text-muted-foreground">
              已封存（{archived.length}）
            </h2>
            <ul aria-label="已封存的帳戶" className="divide-y overflow-hidden rounded-xl border">
              {archived.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  balance={balances.get(account.id) ?? account.initialBalance}
                  onEdit={() => openEdit(account.id)}
                  muted
                />
              ))}
            </ul>
          </section>
        )}
      </div>

      <AccountFormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        account={editing}
        newBase={newBase}
        onSave={save}
        onToggleArchive={toggleArchive}
      />
    </>
  );
}

function AccountRow({
  account,
  balance,
  onEdit,
  muted,
  children,
}: {
  account: Account;
  balance: number;
  onEdit: () => void;
  muted?: boolean;
  children?: ReactNode;
}) {
  // 主幣別不另外標示，手機寬度才放得下信用卡的結帳日與繳款日
  const subtitle = [accountTypeLabel(account.type)];
  if (account.currency !== appConfig.defaultCurrency) subtitle.push(account.currency);
  if (account.type === "credit" && account.statementDay)
    subtitle.push(`${account.statementDay} 日結帳`);
  if (account.type === "credit" && account.dueDay) subtitle.push(`${account.dueDay} 日繳款`);

  return (
    <li className={cn("flex items-center gap-1 bg-card pr-2", muted && "text-muted-foreground")}>
      <button
        type="button"
        onClick={onEdit}
        className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-muted active:bg-muted"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{account.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {subtitle.join(" · ")}
          </span>
        </span>
        <Money
          amount={balance}
          currency={account.currency}
          tone={muted ? "plain" : "signed"}
          className="shrink-0 font-medium"
        />
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {/* A06：點進帳戶明細；帳戶 id 用 query string（靜態輸出不支援動態路由） */}
      <Button variant="ghost" size="icon-sm" asChild>
        <Link
          href={`/accounts/detail?id=${encodeURIComponent(account.id)}`}
          aria-label={`${account.name} 明細`}
        >
          <ReceiptText />
        </Link>
      </Button>
      {children}
    </li>
  );
}
