"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, ReceiptText } from "lucide-react";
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
  type AccountLedgerEntry,
  type AccountLedgerMonth,
} from "@/project-library/dataTransfer/accountLedger";
import { accountTypeLabel } from "@/project-library/dataTransfer/accounts";
import {
  formatMonthHeading,
  groupTransactionsByDay,
  type MonthKey,
} from "@/project-library/dataTransfer/dailyGroups";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import type { Account, Category, ID, Transaction } from "@/project-library/interface/ledger";
import { CreditCardStatementSection } from "./CreditCardStatementSection";

interface LoadedDetail {
  id: ID;
  accounts: Account[];
  categories: Category[];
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
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<LoadedDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [month, setMonth] = useState<MonthKey | typeof ALL>(ALL);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    Promise.all([
      source.listAccounts(),
      source.listCategories(),
      source.listTransactions({ accountId: id }),
    ])
      .then(([accounts, categories, transactions]) => {
        if (!cancelled) setLoaded({ id, accounts, categories, transactions });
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
  // 選的月份沒有交易了（例如刪掉該月最後一筆）就回到全部
  const selectedMonth = months.some((m) => m.month === month) ? month : ALL;
  const shown = selectedMonth === ALL ? months : months.filter((m) => m.month === selectedMonth);
  const accountsById = new Map(current.accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(current.categories.map((c) => [c.id, c]));

  return (
    <DetailShell title={account.name}>
      <AccountSummary account={account} balance={ledger.finalBalance} />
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
              byId={ledger.byId}
            />
          ))}
        </>
      )}
    </DetailShell>
  );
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
  byId,
}: {
  month: AccountLedgerMonth;
  account: Account;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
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
        renderAmount={(tx) => <EntryAmount entry={byId.get(tx.id)} currency={currency} />}
      />
    </section>
  );
}

/** 每列右側：對本帳戶的異動（帶正負號）與該筆之後的餘額 */
function EntryAmount({
  entry,
  currency,
}: {
  entry: AccountLedgerEntry | undefined;
  currency: string;
}) {
  if (!entry) return null;
  const { delta, balanceAfter } = entry;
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
        餘額 <Money amount={balanceAfter} currency={currency} tone="signed" />
      </span>
    </span>
  );
}
