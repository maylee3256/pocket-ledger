"use client";

import { useState } from "react";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import {
  buildCreditCardStatement,
  defaultStatementMonth,
  listStatementMonths,
  type CreditCardStatement,
  type StatementStatus,
} from "@/project-library/dataTransfer/creditCardStatement";
import { formatMonthHeading, type MonthKey } from "@/project-library/dataTransfer/dailyGroups";
import type { Account, ISODate, Transaction } from "@/project-library/interface/ledger";

const STATUS_LABEL: Record<StatementStatus, string> = {
  open: "未結帳",
  "nothing-due": "無需繳款",
  paid: "已繳清",
  overdue: "已逾期",
  unpaid: "待繳款",
};

const STATUS_CLASS: Record<StatementStatus, string> = {
  open: "bg-muted text-muted-foreground",
  "nothing-due": "bg-muted text-muted-foreground",
  paid: "bg-primary/10 text-primary",
  overdue: "bg-destructive/10 text-destructive",
  unpaid: "bg-muted text-foreground",
};

/** 「2/6」：期別選單已標年月，這裡只顯示月/日 */
function shortDate(date: ISODate): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/**
 * 信用卡帳單區塊（A04），放在信用卡的帳戶明細頁。規則與對帳公式見 dataTransfer/creditCardStatement.ts。
 * 獨立成元件：A05 對帳之後也會改帳戶明細頁，兩者互不干擾。
 * transactions 傳入該帳戶的交易（listTransactions({ accountId }) 的結果）即可。
 * 換帳戶時呼叫端用 key={account.id} 重建，選的期別才不會沿用到別張卡。
 */
export function CreditCardStatementSection({
  account,
  transactions,
  today,
}: {
  account: Account;
  transactions: readonly Transaction[];
  today: ISODate;
}) {
  const statementDay = account.statementDay;
  const [picked, setPicked] = useState<MonthKey>();

  if (!statementDay) {
    return (
      <section aria-label="信用卡帳單" className="rounded-xl border border-dashed p-4">
        <h2 className="text-sm font-semibold">信用卡帳單</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          在帳戶頁編輯這張卡、設定結帳日後，這裡會依結帳日切出每期帳單。
        </p>
      </section>
    );
  }

  const months = listStatementMonths(statementDay, transactions, today);
  const month =
    picked && months.includes(picked)
      ? picked
      : (defaultStatementMonth(statementDay, months, today) ?? months[0]!);
  const statement = buildCreditCardStatement(
    { ...account, statementDay },
    transactions,
    month,
    today,
  );
  const currency = account.currency;
  const isOpen = statement.status === "open";

  return (
    <section aria-label="信用卡帳單" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">信用卡帳單</h2>
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="sr-only">帳單期別</span>
          <select
            value={month}
            onChange={(e) => setPicked(e.target.value)}
            // 16px 以上 iOS Safari 才不會在點選時自動放大
            className="h-9 min-w-0 rounded-md border bg-background px-2 text-base"
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonthHeading(m)}帳單
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="whitespace-nowrap">
          期間 {shortDate(statement.start)}–{shortDate(statement.end)}
        </span>
        <span aria-hidden>·</span>
        <span className="whitespace-nowrap">
          {statement.dueDate ? `繳款日 ${shortDate(statement.dueDate)}` : "未設定繳款日"}
        </span>
        <span
          className={cn(
            "ml-auto rounded-full px-2 py-0.5 font-medium whitespace-nowrap",
            STATUS_CLASS[statement.status],
          )}
        >
          {STATUS_LABEL[statement.status]}
        </span>
      </div>

      <div>
        <p className="text-xs text-muted-foreground">
          {isOpen ? `目前累計（${shortDate(statement.end)} 結帳）` : "本期應繳"}
        </p>
        <Money
          amount={isOpen ? statement.closingDebt : statement.amountDue}
          currency={currency}
          className="block text-2xl font-semibold"
        />
      </div>

      {!isOpen && (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">已繳</dt>
            <dd>
              <Money amount={statement.paid} currency={currency} className="font-medium" />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">未繳</dt>
            <dd>
              <Money
                amount={statement.unpaid}
                currency={currency}
                className={cn(
                  "font-medium",
                  statement.status === "overdue" && statement.unpaid > 0 && "text-destructive",
                )}
              />
            </dd>
          </div>
        </dl>
      )}

      <StatementBreakdown statement={statement} currency={currency} />
    </section>
  );
}

/** 對帳明細：期初欠款 + 消費 − 退款／收入 − 繳款 = 期末欠款 */
function StatementBreakdown({
  statement,
  currency,
}: {
  statement: CreditCardStatement;
  currency: string;
}) {
  const rows: { label: string; amount: number; sign?: "+" | "−" }[] = [
    { label: "期初欠款", amount: statement.openingDebt },
    { label: "本期消費", amount: statement.charges, sign: "+" },
    { label: "退款／收入", amount: statement.credits, sign: "−" },
    { label: "本期繳款", amount: statement.payments, sign: "−" },
  ];
  return (
    <details className="border-t pt-3 text-sm">
      <summary className="cursor-pointer text-xs text-muted-foreground select-none">
        對帳明細
      </summary>
      <dl className="mt-2 space-y-1">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">
              {row.sign && (
                <span aria-hidden className="mr-1 inline-block w-3">
                  {row.sign}
                </span>
              )}
              {row.label}
            </dt>
            <dd>
              <Money amount={row.amount} currency={currency} />
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t pt-1 font-medium">
          <dt>
            <span aria-hidden className="mr-1 inline-block w-3">
              =
            </span>
            期末欠款
          </dt>
          <dd>
            <Money amount={statement.closingDebt} currency={currency} />
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        結帳日以前的繳款已算進本期；結帳日之後的繳款算「已繳」，也會出現在下一期的本期繳款。欠款為負代表溢繳。
      </p>
    </details>
  );
}
