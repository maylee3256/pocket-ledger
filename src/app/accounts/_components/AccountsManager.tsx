"use client";

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, GripVertical, HandCoins, Plus } from "lucide-react";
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
  accountGroupNames,
  accountTypeLabel,
  availableCredit,
  changedSortOrders,
  groupAccounts,
  groupActiveAccounts,
  hasAccountGroups,
  isDebtAccount,
  isRegularAccount,
  moveAccount,
  moveAccountGroup,
  moveAccountGroupTo,
  moveAccountTo,
  nextSortOrder,
  placeSavedAccount,
} from "@/project-library/dataTransfer/accounts";
import { accountBalances } from "@/project-library/dataTransfer/balance";
import {
  convertAmount,
  latestRates,
  valuationRates,
} from "@/project-library/dataTransfer/currency";
import { accountsSubtotal, netWorthSummary } from "@/project-library/dataTransfer/netWorth";
import type { Account, ID, Transaction } from "@/project-library/interface/ledger";
import { AccountFormSheet } from "./AccountFormSheet";
import { AccountGroupHeader } from "./AccountGroupHeader";
import { NetWorthOverview } from "./NetWorthOverview";
import { NetWorthYearChart } from "./NetWorthYearChart";
import { useCollapsedAccountGroups } from "./useCollapsedAccountGroups";
import { useDragReorder } from "./useDragReorder";

interface LedgerData {
  accounts: Account[];
  transactions: Transaction[];
}

type FormState = { mode: "closed" } | { mode: "create"; id: ID };

function newAccountId(): ID {
  return crypto.randomUUID();
}

/**
 * 帳戶頁：列出帳戶與目前餘額，可新增、拖曳排序；修改與封存在帳戶明細頁（AccountDetail）操作。
 * A02：有設群組時，使用中帳戶依群組收合顯示（標題列含小計），排序只在群組內移動；
 * 沒有任何群組時維持單一列表。已封存帳戶不分群組，預設收合。上方淨資產總覽不分群組，只略過設為不納入的帳戶。
 */
export function AccountsManager() {
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [data, setData] = useState<LedgerData>();
  const [loadError, setLoadError] = useState<string>();
  const [form, setForm] = useState<FormState>({ mode: "closed" });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);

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

  // X03 往來對象不列在帳戶頁（在 /debts 管理）；D04 餘額調整帳戶也不列。
  // 兩者都不計入淨資產與小計（netWorth.ts 自己排除）
  const allAccounts = useMemo(() => data?.accounts ?? [], [data]);
  const accounts = useMemo(() => allAccounts.filter(isRegularAccount), [allAccounts]);
  const debtCount = useMemo(() => allAccounts.filter(isDebtAccount).length, [allAccounts]);
  const { active, archived } = useMemo(() => groupAccounts(accounts), [accounts]);
  const groups = useMemo(() => groupActiveAccounts(accounts), [accounts]);
  const showGroups = useMemo(() => hasAccountGroups(accounts), [accounts]);
  const groupNames = useMemo(() => accountGroupNames(accounts), [accounts]);
  const { collapsed, toggle: toggleGroup } = useCollapsedAccountGroups();
  const balances = useMemo(
    () => accountBalances(allAccounts, data?.transactions ?? []),
    [allAccounts, data],
  );
  // T13 目前匯率：帳戶上設定的估值匯率 → 該幣別最近一筆交易的匯率；都沒有就不換算（缺匯率）
  const rates = useMemo(
    () =>
      valuationRates(
        allAccounts,
        latestRates(data?.transactions ?? [], allAccounts, appConfig.defaultCurrency),
        appConfig.defaultCurrency,
      ),
    [allAccounts, data],
  );
  const netWorth = useMemo(
    () => netWorthSummary(allAccounts, balances, appConfig.defaultCurrency, rates),
    [allAccounts, balances, rates],
  );

  const newBase = {
    id: form.mode === "create" ? form.id : "",
    sortOrder: nextSortOrder(allAccounts),
  };

  function openCreate() {
    setForm({ mode: "create", id: newAccountId() });
    setSheetOpen(true);
  }

  /**
   * 新增時放到目標組的最後面，排序才不會插進別的帳戶中間；
   * 同時整份重新編號，記帳選單的順序才會跟帳戶頁的群組順序一致（規則見 placeSavedAccount）。
   */
  async function save(account: Account) {
    const { toSave } = placeSavedAccount(accounts, account);
    await Promise.all(toSave.map((a) => source.saveAccount(a)));
    setSheetOpen(false);
    notifyChanged();
  }

  async function move(id: ID, direction: "up" | "down") {
    await applyOrder(moveAccount(accounts, id, direction));
  }

  async function moveGroup(key: string, direction: "up" | "down") {
    await applyOrder(moveAccountGroup(accounts, key, direction));
  }

  async function applyOrder(reordered: Account[]) {
    if (!data || moving) return;
    const changed = changedSortOrders(accounts, reordered);
    if (changed.length === 0) return;
    // 先更新畫面，連按時順序才不會跳回去；寫入完成後再通知重新查詢
    setData({
      ...data,
      accounts: [...reordered, ...allAccounts.filter((a) => !isRegularAccount(a))],
    });
    setMoving(true);
    try {
      await Promise.all(changed.map((a) => source.saveAccount(a)));
    } finally {
      setMoving(false);
      notifyChanged();
    }
  }

  const { draggingId, handleProps, rowStyle } = useDragReorder((id, toIndex) => {
    void applyOrder(moveAccountTo(accounts, id, toIndex));
  });
  const groupDrag = useDragReorder((key, toIndex) => {
    void applyOrder(moveAccountGroupTo(accounts, key, toIndex));
  });

  /** 群組把手的鍵盤操作：上／下方向鍵移動一格 */
  function groupKeyDown(key: string, index: number) {
    return (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "ArrowUp" && index > 0) {
        e.preventDefault();
        void moveGroup(key, "up");
      } else if (e.key === "ArrowDown" && index < groups.length - 1) {
        e.preventDefault();
        void moveGroup(key, "down");
      }
    };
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

        {data && allAccounts.length > 0 && (
          <NetWorthOverview summary={netWorth}>
            <NetWorthYearChart accounts={allAccounts} transactions={data.transactions} />
          </NetWorthOverview>
        )}

        {data && active.length === 0 && (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            還沒有帳戶。按右上角「新增」建立第一個帳戶。
          </div>
        )}

        {active.length > 0 && !showGroups && (
          <ul aria-label="使用中的帳戶" className="divide-y overflow-hidden rounded-xl border">
            {active.map((account, index) => activeRow("all", account, index, active.length))}
          </ul>
        )}

        {active.length > 0 && showGroups && (
          <div className="space-y-3">
            {groups.map((group, groupIndex) => {
              const name = group.name ?? "未分組";
              const listId = `account-group-${groupIndex}`;
              const isCollapsed = collapsed.has(group.key);
              return (
                <section
                  key={group.key}
                  aria-label={`群組：${name}`}
                  data-drag-row
                  style={groupDrag.rowStyle("groups", group.key, groupIndex)}
                  className={cn(
                    "divide-y overflow-hidden rounded-xl border bg-card",
                    groupDrag.draggingId === group.key &&
                      "shadow-lg ring-1 ring-border select-none",
                  )}
                >
                  <AccountGroupHeader
                    name={name}
                    count={group.accounts.length}
                    subtotal={accountsSubtotal(
                      group.accounts,
                      balances,
                      appConfig.defaultCurrency,
                      rates,
                    )}
                    collapsed={isCollapsed}
                    controlsId={listId}
                    onToggle={() => toggleGroup(group.key)}
                    dragHandle={
                      groups.length < 2
                        ? undefined
                        : {
                            ...groupDrag.handleProps("groups", group.key, groupIndex),
                            onKeyDown: groupKeyDown(group.key, groupIndex),
                          }
                    }
                    moving={moving}
                  />
                  {/* 收合時不渲染：留著隱藏的清單會讓 divide-y 在標題下多一條線 */}
                  {!isCollapsed && (
                    <ul id={listId} aria-label={`${name}的帳戶`} className="divide-y">
                      {group.accounts.map((account, index) =>
                        activeRow(group.key, account, index, group.accounts.length),
                      )}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {debtCount > 0 && (
          <Link
            href="/debts"
            className="flex items-center gap-3 rounded-xl border px-3 py-3 text-sm hover:bg-muted"
          >
            <HandCoins className="size-5 text-primary" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">應收應付</span>
              <span className="text-xs text-muted-foreground">
                {debtCount} 個往來對象・未結金額不計入淨資產
              </span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </Link>
        )}

        {archived.length > 0 && (
          <section aria-labelledby="archived-heading" className="space-y-2">
            <h2 id="archived-heading" className="text-sm font-medium text-muted-foreground">
              <button
                type="button"
                aria-expanded={archivedOpen}
                aria-controls={archivedOpen ? "archived-list" : undefined}
                onClick={() => setArchivedOpen((open) => !open)}
                className="flex min-h-11 w-full items-center gap-1 rounded-md px-1 text-left outline-none focus-visible:bg-muted active:bg-muted"
              >
                {archivedOpen ? (
                  <ChevronDown className="size-4" aria-hidden />
                ) : (
                  <ChevronRight className="size-4" aria-hidden />
                )}
                已封存（{archived.length}）
              </button>
            </h2>
            {archivedOpen && (
              <ul
                id="archived-list"
                aria-label="已封存的帳戶"
                className="divide-y overflow-hidden rounded-xl border"
              >
                {archived.map((account) => (
                  <AccountRow
                    key={account.id}
                    account={account}
                    balance={balances.get(account.id) ?? account.initialBalance}
                    rate={rates.get(account.currency)}
                    muted
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <AccountFormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        newBase={newBase}
        groupNames={groupNames}
        accounts={allAccounts}
        onSave={save}
      />
    </>
  );

  /**
   * 使用中帳戶的一列：按住右側把手拖曳排序，只在同一組（群組或未分組時的整份列表）內移動。
   * 把手可用鍵盤聚焦，按上／下方向鍵移動一格。
   */
  function activeRow(listKey: string, account: Account, index: number, count: number) {
    function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
      if (e.key === "ArrowUp" && index > 0) {
        e.preventDefault();
        void move(account.id, "up");
      } else if (e.key === "ArrowDown" && index < count - 1) {
        e.preventDefault();
        void move(account.id, "down");
      }
    }
    return (
      <AccountRow
        key={account.id}
        account={account}
        balance={balances.get(account.id) ?? account.initialBalance}
        rate={rates.get(account.currency)}
        style={rowStyle(listKey, account.id, index)}
        dragging={draggingId === account.id}
      >
        {count > 1 && (
          <button
            type="button"
            aria-label={`拖曳排序 ${account.name}（可用上下鍵移動）`}
            disabled={moving}
            onKeyDown={onKeyDown}
            {...handleProps(listKey, account.id, index)}
            className="flex size-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:opacity-50"
          >
            <GripVertical className="size-5" aria-hidden />
          </button>
        )}
      </AccountRow>
    );
  }
}

function AccountRow({
  account,
  balance,
  rate,
  muted,
  style,
  dragging,
  children,
}: {
  account: Account;
  balance: number;
  /** T13 外幣帳戶的目前匯率；有值時餘額下方顯示約當主幣別 */
  rate?: string;
  muted?: boolean;
  /** 拖曳排序時的位移 */
  style?: CSSProperties;
  /** 正在被拖曳：加陰影、浮在其他列上方 */
  dragging?: boolean;
  children?: ReactNode;
}) {
  // 主幣別不另外標示。信用卡的結帳日、繳款日另起一行：
  // 與類型、幣別擠同一行時 390 寬會被 truncate 截掉「20 日繳款」（A04 修正），下方改成分段換行
  const subtitle = [accountTypeLabel(account.type)];
  if (account.currency !== appConfig.defaultCurrency) subtitle.push(account.currency);
  if (account.excludeFromNetWorth) subtitle.push("不計入淨資產");
  const billing: string[] = [];
  if (account.type === "credit" && account.statementDay)
    billing.push(`${account.statementDay} 日結帳`);
  if (account.type === "credit" && account.dueDay) billing.push(`${account.dueDay} 日繳款`);
  const available = availableCredit(account, balance);
  const converted =
    rate && account.currency !== appConfig.defaultCurrency
      ? convertAmount(balance, account.currency, rate, appConfig.defaultCurrency)
      : null;

  return (
    <li
      data-drag-row
      style={style}
      className={cn(
        "flex items-center gap-1 bg-card pr-2",
        muted && "text-muted-foreground",
        dragging && "shadow-lg ring-1 ring-border select-none",
      )}
    >
      {/* A06：點整列進帳戶明細；帳戶 id 用 query string（靜態輸出不支援動態路由） */}
      <Link
        href={`/accounts/detail?id=${encodeURIComponent(account.id)}`}
        className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-muted active:bg-muted"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{account.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {subtitle.join(" · ")}
          </span>
          {billing.length > 0 && (
            // 每段不斷行、段與段之間可換行：餘額很長（外幣、大額）時寧可折成兩行也不截斷
            <span className="flex flex-wrap gap-x-1 text-xs text-muted-foreground">
              {billing.map((text, i) => (
                <span key={text} className="whitespace-nowrap">
                  {text}
                  {i < billing.length - 1 && " ·"}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <Money
            amount={balance}
            currency={account.currency}
            tone={muted ? "plain" : "signed"}
            className="font-medium"
          />
          {converted !== null && (
            <span className="text-xs text-muted-foreground">
              ≈ <Money amount={converted} currency={appConfig.defaultCurrency} />
            </span>
          )}
          {available !== undefined && (
            <span className="text-xs text-muted-foreground">
              可用 <Money amount={available} currency={account.currency} />
            </span>
          )}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
      {children}
    </li>
  );
}
