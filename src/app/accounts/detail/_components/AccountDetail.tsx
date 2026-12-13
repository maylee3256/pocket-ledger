"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, ChevronLeft, ReceiptText } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  buildAccountLedger,
  groupAccountLedgerByMonth,
  reconciledBalance,
  toggleReconciled,
  type AccountLedgerEntry,
  type AccountLedgerMonth,
} from "@/project-library/dataTransfer/accountLedger";
import { accountTypeLabel } from "@/project-library/dataTransfer/accounts";
import {
  formatMonthHeading,
  groupTransactionsByDay,
  type DailyGroup,
  type MonthKey,
} from "@/project-library/dataTransfer/dailyGroups";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, ID, Project, Transaction } from "@/project-library/interface/ledger";
import type { LedgerSource } from "@/project-library/fetcher/LedgerSource";
import { CreditCardStatementSection } from "./CreditCardStatementSection";

interface LoadedDetail {
  id: ID;
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  transactions: Transaction[];
}

const ALL = "all";

/**
 * 帳戶明細（A06）：上方帳戶資訊與目前餘額，下方依月分段、依日分組列出該帳戶的交易，
 * 每筆顯示對本帳戶的異動（轉出為負、轉入為正）與該筆之後的餘額。數字規則見 dataTransfer/accountLedger.ts。
 * 預設顯示全部月份；可以用選單只看某個月。封存帳戶照樣可看。
 * 信用卡另有帳單區塊（A04，CreditCardStatementSection），依結帳日切期別，與下方按月明細各自切換。
 */
export function AccountDetail() {
  const id = useSearchParams().get("id") ?? "";
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [reconcileMode, setReconcileMode] = useState(false);
  const [reconcileError, setReconcileError] = useState<string>();
  const [loaded, setLoaded] = useState<LoadedDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [month, setMonth] = useState<MonthKey | typeof ALL>(ALL);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listProjects(),
      source.listTransactions({ accountId: id }),
    ])
      .then(([accounts, categories, projects, transactions]) => {
        if (!cancelled) setLoaded({ id, accounts, categories, projects, transactions });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "讀取失敗");
      });
    return () => {
      cancelled = true;
    };
  }, [source, revision, id]);

  // 換帳戶時舊帳戶的資料不顯示，避免標題與內容對不上
  const current = loaded?.id === id ? loaded : undefined;
  const account = current?.accounts.find((a) => a.id === id);

  if (loadError) {
    return (
      <DetailShell title="帳戶明細">
        <p role="alert" className="text-sm text-destructive">
          無法讀取帳戶明細：{loadError}
        </p>
      </DetailShell>
    );
  }

  if (!id || (current && !account)) {
    return (
      <DetailShell title="帳戶明細">
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <p className="text-sm text-muted-foreground">找不到這個帳戶，可能已被刪除或連結有誤。</p>
          <Button asChild variant="outline">
            <Link href="/accounts">回帳戶頁</Link>
          </Button>
        </div>
      </DetailShell>
    );
  }

  if (!current || !account) return <DetailShell title="帳戶明細" />;

  /** 對帳：一次寫入（整日全選也只一次 saveTransactions），成功後 notifyChanged 重新查詢 */
  const toggleReconciledTxs = async (targets: Transaction[]) => {
    if (targets.length === 0 || saving) return;
    setSaving(true);
    setReconcileError(undefined);
    try {
      await saveToggled(source, targets);
      notifyChanged();
    } catch (e) {
      setReconcileError(e instanceof Error ? e.message : "儲存失敗");
    } finally {
      setSaving(false);
    }
  };
  const toggleOne = (tx: Transaction) => toggleReconciledTxs([tx]);
  const toggleDay = (group: DailyGroup) => {
    // 當日全已核對就全部取消，否則把還沒勾的全勾起來
    const allOn = group.transactions.every((t) => t.reconciled === true);
    const targets = group.transactions.filter((t) => (t.reconciled === true) === allOn);
    return toggleReconciledTxs(targets);
  };

  const ledger = buildAccountLedger(account, current.transactions);
  const months = groupAccountLedgerByMonth(ledger.entries);
  // 選的月份沒有交易了（例如刪掉該月最後一筆）就回到全部
  const selectedMonth = months.some((m) => m.month === month) ? month : ALL;
  const shown = selectedMonth === ALL ? months : months.filter((m) => m.month === selectedMonth);
  const accountsById = new Map(current.accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(current.categories.map((c) => [c.id, c]));
  const projectsById = new Map(current.projects.map((p) => [p.id, p]));

  return (
    <DetailShell title={account.name}>
      <AccountSummary account={account} balance={ledger.finalBalance} />
      {account.type === "credit" && months.length > 0 && (
        <ReconcilePanel
          account={account}
          transactions={current.transactions}
          currentBalance={ledger.finalBalance}
          active={reconcileMode}
          onToggle={() => setReconcileMode((v) => !v)}
          error={reconcileError}
        />
      )}
      {account.type === "credit" && (
        <CreditCardStatementSection
          key={account.id}
          account={account}
          transactions={current.transactions}
          today={todayISO()}
        />
      )}

      {months.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <ReceiptText className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">這個帳戶還沒有交易</p>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">共 {ledger.entries.length} 筆</p>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">期間</span>
              <select
                value={selectedMonth}
                onChange={(e) => setMonth(e.target.value)}
                // 16px 以上 iOS Safari 才不會在點選時自動放大
                className="h-9 rounded-md border bg-background px-2 text-base"
              >
                <option value={ALL}>全部</option>
                {months.map((m) => (
                  <option key={m.month} value={m.month}>
                    {formatMonthHeading(m.month)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {shown.map((m) => (
            <MonthSection
              key={m.month}
              month={m}
              account={account}
              accountsById={accountsById}
              categoriesById={categoriesById}
              projectsById={projectsById}
              byId={ledger.byId}
              reconcile={
                // 換帳戶時 reconcileMode 不會重置，這裡也要擋非信用卡
                account.type === "credit" && reconcileMode
                  ? { onToggle: toggleOne, onToggleDay: toggleDay }
                  : undefined
              }
            />
          ))}
        </>
      )}
    </DetailShell>
  );
}

/** A05：一次 saveTransactions 寫入切換後的交易 */
function saveToggled(source: LedgerSource, targets: readonly Transaction[]): Promise<void> {
  const now = Date.now();
  return source.saveTransactions(targets.map((t) => toggleReconciled(t, now)));
}

/** 頁首沿用子頁做法（設定 › 分類）：右上角返回上一層 */
function DetailShell({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/accounts">
              <ChevronLeft /> 帳戶
            </Link>
          </Button>
        }
      />
      <div className="space-y-4 p-4">{children}</div>
    </>
  );
}

function AccountSummary({ account, balance }: { account: Account; balance: number }) {
  const subtitle = [accountTypeLabel(account.type), account.currency];
  if (account.excludeFromNetWorth) subtitle.push("不計入淨資產");
  if (account.archived) subtitle.push("已封存");
  const isCredit = account.type === "credit";
  return (
    <section
      aria-label="帳戶資訊"
      className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
    >
      <div>
        <p className="text-xs text-muted-foreground">目前餘額・{subtitle.join(" · ")}</p>
        <Money
          amount={balance}
          currency={account.currency}
          tone="signed"
          className="block text-2xl font-semibold"
        />
      </div>
      {isCredit && (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">結帳日</dt>
            <dd className="font-medium">
              {account.statementDay ? `每月 ${account.statementDay} 日` : "未設定"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">繳款日</dt>
            <dd className="font-medium">
              {account.dueDay ? `每月 ${account.dueDay} 日` : "未設定"}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function MonthSection({
  month,
  account,
  accountsById,
  categoriesById,
  projectsById,
  byId,
  reconcile,
}: {
  month: AccountLedgerMonth;
  account: Account;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
  byId: ReadonlyMap<ID, AccountLedgerEntry>;
  /** A05 對帳模式：點一列切換「已核對」，不開編輯、不能左滑刪除 */
  reconcile?: { onToggle: (tx: Transaction) => void; onToggleDay: (group: DailyGroup) => void };
}) {
  // 日小計（DailyTransactionList 的日標題）以主幣別顯示，外幣帳戶就不顯示小計，避免幣別標錯
  const isMain = account.currency === appConfig.defaultCurrency;
  const groups = groupTransactionsByDay(
    month.entries.map((e) => e.tx),
    () => isMain,
  );
  const currency = account.currency;
  const reconciledIds = reconcile
    ? new Set(month.entries.filter((e) => e.tx.reconciled === true).map((e) => e.tx.id))
    : undefined;
  return (
    <section aria-label={formatMonthHeading(month.month)} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-1">
        <h2 className="text-sm font-semibold">{formatMonthHeading(month.month)}</h2>
        <p className="text-xs text-muted-foreground">
          月底餘額{" "}
          <Money
            amount={month.closingBalance}
            currency={currency}
            tone="signed"
            className="font-medium"
          />
        </p>
        <p className="flex w-full gap-3 text-xs text-muted-foreground">
          <span>
            流入 <Money amount={month.inflow} currency={currency} tone="income" showPlus />
          </span>
          <span>
            流出 <Money amount={-month.outflow} currency={currency} tone="expense" />
          </span>
        </p>
      </div>
      <DailyTransactionList
        groups={groups}
        accountsById={accountsById}
        categoriesById={categoriesById}
        projectsById={projectsById}
        selectedIds={reconciledIds}
        onSelect={reconcile?.onToggle}
        onToggleDay={reconcile?.onToggleDay}
        renderAmount={(tx) => (
          <EntryAmount
            entry={byId.get(tx.id)}
            currency={currency}
            showReconciled={account.type === "credit"}
          />
        )}
      />
    </section>
  );
}

/** 每列右側：對本帳戶的異動（帶正負號）與該筆之後的餘額 */
function EntryAmount({
  entry,
  currency,
  showReconciled,
}: {
  entry: AccountLedgerEntry | undefined;
  currency: string;
  showReconciled: boolean;
}) {
  if (!entry) return null;
  const { delta, balanceAfter } = entry;
  const reconciled = showReconciled && entry.tx.reconciled === true;
  return (
    <span className="flex shrink-0 flex-col items-end">
      <Money
        amount={delta}
        currency={currency}
        tone={delta > 0 ? "income" : delta < 0 ? "expense" : "transfer"}
        showPlus
        className="text-sm font-medium"
      />
      <span className="text-xs text-muted-foreground">
        {reconciled && <Check className="mr-0.5 inline size-3 text-primary" aria-label="已核對" />}
        餘額 <Money amount={balanceAfter} currency={currency} tone="signed" />
      </span>
    </span>
  );
}

/**
 * A05 對帳（只有信用卡帳戶）：開關對帳模式；開啟後顯示已核對餘額與「目前餘額 − 已核對餘額」的差額。
 * 差額為 0 代表所有影響餘額的交易都核對過；不為 0 就是還有未核對的交易，逐筆勾選找出對不上的那筆。
 */
function ReconcilePanel({
  account,
  transactions,
  currentBalance,
  active,
  onToggle,
  error,
}: {
  account: Account;
  transactions: readonly Transaction[];
  currentBalance: number;
  active: boolean;
  onToggle: () => void;
  error?: string;
}) {
  const reconciled = reconciledBalance(account, transactions);
  const diff = currentBalance - reconciled;
  const count = transactions.filter((t) => t.reconciled === true).length;
  return (
    <section aria-label="對帳" className="space-y-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">對帳</p>
        <Button
          variant={active ? "default" : "outline"}
          size="sm"
          aria-pressed={active}
          onClick={onToggle}
        >
          {active ? "完成對帳" : "對帳模式"}
        </Button>
      </div>
      {active && (
        <>
          <p className="text-xs text-muted-foreground">
            點一筆交易標為已核對（再點取消）。拿帳單或 App 上的餘額比對已核對餘額。
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">已核對餘額（{count} 筆）</dt>
              <dd>
                <Money
                  amount={reconciled}
                  currency={account.currency}
                  tone="signed"
                  className="font-medium"
                />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">與目前餘額差額</dt>
              <dd>
                <Money
                  amount={diff}
                  currency={account.currency}
                  tone="signed"
                  className="font-medium"
                />
                {diff === 0 && (
                  <span className="ml-1 text-xs text-muted-foreground">已全部核對</span>
                )}
              </dd>
            </div>
          </dl>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          儲存失敗：{error}
        </p>
      )}
    </section>
  );
}
