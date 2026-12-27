"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Pencil, ReceiptText } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { ForeignSpendNote } from "@/components/TransactionList/ForeignSpendNote";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { usePageAccountForNewTransaction } from "@/components/Transaction/TransactionFormProvider";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  buildAccountLedger,
  groupAccountLedgerByMonth,
  summarizeAccountMonth,
  type AccountLedgerEntry,
  type AccountLedgerMonth,
} from "@/project-library/dataTransfer/accountLedger";
import {
  accountGroupNames,
  accountTypeLabel,
  availableCredit,
  isRegularAccount,
  placeSavedAccount,
} from "@/project-library/dataTransfer/accounts";
import {
  formatMonthHeading,
  groupTransactionsByDay,
  type MonthKey,
} from "@/project-library/dataTransfer/dailyGroups";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type {
  Account,
  Category,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";
import { AccountFormSheet } from "../../_components/AccountFormSheet";
import { CreditCardStatementSection } from "./CreditCardStatementSection";

interface LoadedDetail {
  id: ID;
  accounts: Account[];
  categories: Category[];
  projects: Project[];
  transactions: Transaction[];
}

/**
 * 帳戶明細（A06）：上方帳戶資訊與目前餘額，下方依月分段、依日分組列出該帳戶的交易，
 * 每筆顯示對本帳戶的異動（轉出為負、轉入為正）與該筆之後的餘額。數字規則見 dataTransfer/accountLedger.ts。
 * 一次看一個月，左右箭頭切換有交易的月份，預設最新一個月；每月摘要依類型列出支出、收入、轉入、轉出、
 * 應收應付與總計（沒有的不顯示）。封存帳戶照樣可看。
 * 有結帳日的信用卡改用帳單期別（A04、A05，CreditCardStatementSection）：期別切換、帳單摘要、繳款紀錄、
 * 本期明細與對帳模式都在裡面，不顯示按月明細；沒設結帳日的信用卡顯示提示與按月明細。
 * 修改帳戶與封存／取消封存在這頁右上角鉛筆圖示操作（帳戶頁只負責新增與排序）。
 * 在這頁按底部「＋」記帳時，帳戶預設帶入這個帳戶（usePageAccountForNewTransaction）。
 */
export function AccountDetail() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  /** 首頁自動扣繳提醒連過來時指定的帳單期別 */
  const statementMonth = searchParams.get("month") ?? undefined;
  usePageAccountForNewTransaction(id || undefined);
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<LoadedDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [month, setMonth] = useState<MonthKey>();
  const [editOpen, setEditOpen] = useState(false);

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

  const ledger = buildAccountLedger(account, current.transactions);
  const months = groupAccountLedgerByMonth(ledger.entries);
  // months 新的在前；選的月份沒有交易了（例如刪掉該月最後一筆）或還沒選就看最新一個月
  const found = months.findIndex((m) => m.month === month);
  const monthIndex = found === -1 ? 0 : found;
  const shown = months[monthIndex];
  const accountsById = new Map(current.accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(current.categories.map((c) => [c.id, c]));
  const projectsById = new Map(current.projects.map((p) => [p.id, p]));
  const regularAccounts = current.accounts.filter(isRegularAccount);

  /**
   * 換群組、封存切換時放到目標組的最後面，並整份重新編號（規則見 placeSavedAccount），
   * 與帳戶頁新增時同一套，排序才不會插進別的帳戶中間。
   */
  async function persist(saved: Account) {
    const { toSave } = placeSavedAccount(regularAccounts, saved);
    await Promise.all(toSave.map((a) => source.saveAccount(a)));
    setEditOpen(false);
    notifyChanged();
  }

  return (
    <DetailShell
      title={account.name}
      actions={
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-muted-foreground"
          aria-label={`編輯 ${account.name}`}
          onClick={() => setEditOpen(true)}
        >
          <Pencil className="size-5" aria-hidden />
        </Button>
      }
    >
      <AccountSummary account={account} balance={ledger.finalBalance} />
      {account.type === "credit" && account.statementDay ? (
        <CreditCardStatementSection
          key={`${account.id}:${statementMonth ?? ""}`}
          account={account}
          statementDay={account.statementDay}
          transactions={current.transactions}
          accountsById={accountsById}
          categoriesById={categoriesById}
          projectsById={projectsById}
          ledgerById={ledger.byId}
          today={todayISO()}
          initialMonth={statementMonth}
        />
      ) : (
        <>
          {account.type === "credit" && (
            <section aria-label="信用卡帳單" className="rounded-xl border border-dashed p-4">
              <h2 className="text-sm font-semibold">信用卡帳單</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                按右上角鉛筆圖示設定結帳日後，這裡會依結帳日切出每期帳單，也能逐期對帳。
              </p>
            </section>
          )}
          {months.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
              <ReceiptText className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">這個帳戶還沒有交易</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="上個月"
                  disabled={monthIndex >= months.length - 1}
                  onClick={() => setMonth(months[monthIndex + 1]?.month)}
                >
                  <ChevronLeft />
                </Button>
                <span className="font-medium tabular-nums" aria-live="polite">
                  {formatMonthHeading(shown.month)}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="下個月"
                  disabled={monthIndex === 0}
                  onClick={() => setMonth(months[monthIndex - 1]?.month)}
                >
                  <ChevronRight />
                </Button>
              </div>

              <MonthSection
                key={shown.month}
                month={shown}
                account={account}
                accountsById={accountsById}
                categoriesById={categoriesById}
                projectsById={projectsById}
                byId={ledger.byId}
              />
            </>
          )}
        </>
      )}
      <AccountFormSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        account={account}
        newBase={{ id: account.id, sortOrder: account.sortOrder }}
        groupNames={accountGroupNames(regularAccounts)}
        accounts={current.accounts}
        onSave={persist}
        onToggleArchive={(a) => persist({ ...a, archived: !a.archived })}
      />
    </DetailShell>
  );
}

/** 頁首：標題前的「‹」與標題一起是返回帳戶頁的連結 */
function DetailShell({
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
      <PageHeader title={title} backHref="/accounts" backLabel="返回帳戶" actions={actions} />
      <div className="space-y-4 p-4">{children}</div>
    </>
  );
}

function AccountSummary({ account, balance }: { account: Account; balance: number }) {
  const subtitle = [accountTypeLabel(account.type), account.currency];
  if (account.excludeFromNetWorth) subtitle.push("不計入淨資產");
  if (account.archived) subtitle.push("已封存");
  const isCredit = account.type === "credit";
  const available = availableCredit(account, balance);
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
          {available !== undefined && (
            <>
              <div>
                <dt className="text-xs text-muted-foreground">信用額度</dt>
                <dd>
                  <Money
                    amount={account.creditLimit!}
                    currency={account.currency}
                    className="font-medium"
                  />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">剩餘可用額度</dt>
                <dd>
                  <Money
                    amount={available}
                    currency={account.currency}
                    className={cn("font-medium", available < 0 && "text-destructive")}
                  />
                </dd>
              </div>
            </>
          )}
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
}: {
  month: AccountLedgerMonth;
  account: Account;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
  byId: ReadonlyMap<ID, AccountLedgerEntry>;
}) {
  // 日小計（DailyTransactionList 的日標題）以主幣別顯示，外幣帳戶就不顯示小計，避免幣別標錯
  const isMain = account.currency === appConfig.defaultCurrency;
  const groups = groupTransactionsByDay(
    month.entries.map((e) => e.tx),
    () => isMain,
  );
  const currency = account.currency;
  return (
    <section aria-label={formatMonthHeading(month.month)} className="space-y-2">
      <MonthBreakdown month={month} account={account} accountsById={accountsById} />
      <DailyTransactionList
        groups={groups}
        accountsById={accountsById}
        categoriesById={categoriesById}
        projectsById={projectsById}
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

/**
 * 每月摘要（參考 Moze）：每個類型一列「名稱・筆數・進度條・金額」，沒有交易的類型不顯示；
 * 進度條長度相對於本月最大的一項，一眼看出比例，數值以右邊金額為準。下方總計一定顯示。
 */
function MonthBreakdown({
  month,
  account,
  accountsById,
}: {
  month: AccountLedgerMonth;
  account: Account;
  accountsById: ReadonlyMap<ID, Account>;
}) {
  const sum = summarizeAccountMonth(month.entries, account.id, accountsById);
  const currency = account.currency;
  const rows = [
    { label: "支出", part: sum.expense, tone: "expense" as const, bar: "bg-expense" },
    { label: "收入", part: sum.income, tone: "income" as const, bar: "bg-income" },
    { label: "轉入", part: sum.transferIn, tone: "income" as const, bar: "bg-income/60" },
    { label: "轉出", part: sum.transferOut, tone: "expense" as const, bar: "bg-expense/60" },
    { label: "應收應付", part: sum.debt, tone: "signed" as const, bar: "bg-primary/60" },
  ].filter((r) => r.part.count > 0);
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.part.amount)));
  return (
    <section aria-label="本月摘要" className="space-y-2 px-1">
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-2 text-sm">
            <span className="w-16 shrink-0">{r.label}</span>
            <span className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
              {r.part.count} 筆
            </span>
            <span aria-hidden className="block h-1.5 min-w-0 flex-1 rounded-full bg-muted">
              <span
                className={`block h-full rounded-full ${r.bar}`}
                style={{ width: `${max > 0 ? (Math.abs(r.part.amount) / max) * 100 : 0}%` }}
              />
            </span>
            <Money
              amount={r.part.amount}
              currency={currency}
              tone={r.tone}
              className="w-24 shrink-0 text-right"
            />
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t pt-2 text-sm font-medium">
        <span className="w-16 shrink-0">總計</span>
        <span className="w-10 shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
          {sum.total.count} 筆
        </span>
        <span className="flex-1" />
        <Money
          amount={sum.total.amount}
          currency={currency}
          tone="signed"
          className="shrink-0 text-right"
        />
      </div>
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
      <Money amount={delta} currency={currency} className="text-sm font-medium" />
      <ForeignSpendNote tx={entry.tx} currency={currency} />
      <span className="text-xs text-muted-foreground">
        {reconciled && <Check className="mr-0.5 inline size-3 text-primary" aria-label="已核對" />}
        餘額 <Money amount={balanceAfter} currency={currency} />
      </span>
    </span>
  );
}
