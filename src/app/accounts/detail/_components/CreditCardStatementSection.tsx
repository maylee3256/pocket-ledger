"use client";

import { useState, type ReactNode } from "react";
import { CalendarClock, Check, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { ForeignSpendNote } from "@/components/TransactionList/ForeignSpendNote";
import { useOpenNewTransaction } from "@/components/Transaction/TransactionFormProvider";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  toggleReconciled,
  type AccountLedgerEntry,
} from "@/project-library/dataTransfer/accountLedger";
import { evaluateAutopay } from "@/project-library/dataTransfer/cardAutopay";
import {
  buildCreditCardStatement,
  cancelDeferral,
  defaultStatementMonth,
  deferToNextStatement,
  deferredOutTransactions,
  listStatementMonths,
  statementDateOf,
  statementMonthOf,
  statementPayments,
  statementPeriod,
  isCardPayment,
  reconcilableTransactions,
  statementReconcileStats,
  statementTransactions,
  type CreditCardStatement,
  type StatementReconcileStats,
  type StatementStatus,
} from "@/project-library/dataTransfer/creditCardStatement";
import {
  formatMonthHeading,
  groupTransactionsByDay,
  type DailyGroup,
  type MonthKey,
} from "@/project-library/dataTransfer/dailyGroups";
import { runDueAutopay } from "@/project-library/fetcher/runDueAutopay";
import type {
  Account,
  Category,
  ID,
  ISODate,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";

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

/** 「12/15」：期別標題另標年月，這裡只顯示月/日 */
/** 現在時間（毫秒），只在點擊時呼叫 */
function nowMs(): number {
  return Date.now();
}

function shortDate(date: ISODate): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/**
 * 信用卡帳單（A04）與對帳（A05），放在有結帳日的信用卡帳戶明細頁，取代按月分段的明細。
 * 由上到下：期別切換（‹ 11/16–12/15 ›）、帳單摘要、繳款紀錄、本期明細。
 * 明細標題列的「對帳」（或摘要的對帳筆數）切換整頁到對帳模式：摘要換成對帳統計、
 * 點一筆交易切換已對帳、列尾可延後一期入帳或取消延後；明細標題列的「全部選取」／「全部取消」一次勾選或清掉本期對帳。數字規則見 dataTransfer/creditCardStatement.ts。
 * 換帳戶時呼叫端用 key={account.id} 重建，選的期別與對帳模式才不會沿用到別張卡。
 */
export function CreditCardStatementSection({
  account,
  statementDay,
  transactions,
  accountsById,
  categoriesById,
  projectsById,
  ledgerById,
  today,
  initialMonth,
}: {
  account: Account;
  statementDay: number;
  /** 該帳戶的交易（listTransactions({ accountId }) 的結果） */
  transactions: readonly Transaction[];
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
  /** buildAccountLedger 的 byId：每列顯示對本卡的異動 */
  ledgerById: ReadonlyMap<ID, AccountLedgerEntry>;
  today: ISODate;
  /** 一開始顯示的期別（例如首頁自動扣繳提醒連過來的 ?month=）；沒有或不在可選期別內就用預設 */
  initialMonth?: MonthKey;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const openNew = useOpenNewTransaction();
  const [picked, setPicked] = useState<MonthKey | undefined>(initialMonth);
  const [reconcileMode, setReconcileMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const billing = { ...account, statementDay };
  const months = listStatementMonths(statementDay, transactions, today);
  const month =
    picked && months.includes(picked)
      ? picked
      : (defaultStatementMonth(statementDay, months, today) ?? months[0]!);
  const index = months.indexOf(month);
  const older = months[index + 1];
  const newer = months[index - 1];

  const statement = buildCreditCardStatement(billing, transactions, month, today);
  const details = statementTransactions(account.id, transactions, statement);
  const deferredOut = deferredOutTransactions(account.id, transactions, statement);
  const payments = statementPayments(billing, transactions, month);
  const stats = statementReconcileStats(account.id, details);
  const currency = account.currency;
  const autopay = evaluateAutopay(account, accountsById, transactions, today, 0);
  const autopayHint =
    autopay.kind === "needs-reconcile" && autopay.month === month
      ? `自動扣繳：還有 ${autopay.unreconciledCount} 筆未對帳，對完帳後自動繳款。`
      : autopay.kind === "invalid-source" && autopay.month === month
        ? "自動扣繳：扣款帳戶已封存、刪除或幣別不同，沒有自動繳款。請編輯帳戶改選扣款帳戶。"
        : undefined;

  /** 一次 saveTransactions 寫入，成功後 notifyChanged 重新查詢 */
  const save = async (next: Transaction[]) => {
    if (next.length === 0 || saving) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await source.saveTransactions(next);
      // 對完帳可能讓到期的帳單符合自動扣繳條件，立刻補繳，不必等下次開啟 App
      if (account.autopay) {
        await runDueAutopay(source, { today }).catch((e: unknown) =>
          console.error("信用卡自動扣繳失敗", e),
        );
      }
      notifyChanged();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "儲存失敗");
    } finally {
      setSaving(false);
    }
  };
  const toggleOne = (tx: Transaction) => save([toggleReconciled(tx, Date.now())]);
  const toggleDay = (group: DailyGroup) => {
    // 當日全已對帳就全部取消，否則把還沒勾的全勾起來
    const allOn = group.transactions.every((t) => t.reconciled === true);
    const now = Date.now();
    return save(
      group.transactions
        .filter((t) => (t.reconciled === true) === allOn)
        .map((t) => toggleReconciled(t, now)),
    );
  };
  /** 本期全部設成已對帳或全部取消（範圍同 statementReconcileStats：本期、排除繳款） */
  const setAllReconciled = (on: boolean) => {
    const now = nowMs(); // 經 props 傳進子元件，用 nowMs 避免 React Compiler 誤判
    return save(
      reconcilableTransactions(account.id, details)
        .filter((t) => (t.reconciled === true) !== on)
        .map((t) => toggleReconciled(t, now)),
    );
  };
  const defer = (tx: Transaction) => save([deferToNextStatement(tx, statementDay, Date.now())]);
  // 用 nowMs 而不是直接 Date.now：取消延後一定會經由 renderRowAction 傳進列表，React Compiler 會誤判成 render 時呼叫
  const undefer = (tx: Transaction) => save([cancelDeferral(tx, nowMs())]);

  const addPayment = () =>
    openNew({
      type: "transfer",
      toAccountId: account.id,
      ...(statement.unpaid > 0 ? { amount: statement.unpaid } : {}),
    });

  /** 延後到哪一期的期間文字，例如「12/16–1/15」 */
  const periodLabelOf = (tx: Transaction) => {
    const p = statementPeriod(billing, statementMonthOf(statementDay, statementDateOf(tx)));
    return `${shortDate(p.start)}–${shortDate(p.end)}`;
  };

  const renderAmount = (tx: Transaction) => {
    const entry = ledgerById.get(tx.id);
    const deferred = statementDateOf(tx) !== tx.date;
    // 繳款不對帳：舊資料就算勾過也不顯示已對帳
    const reconciled = tx.reconciled === true && !isCardPayment(account.id, tx);
    return (
      <span className="flex shrink-0 flex-col items-end">
        {entry && (
          <Money amount={entry.delta} currency={currency} className="text-sm font-medium" />
        )}
        <ForeignSpendNote tx={tx} currency={currency} />
        {(deferred || reconciled) && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {deferred && <span>延後入帳</span>}
            {reconciled && <Check className="size-3 text-primary" aria-label="已對帳" />}
          </span>
        )}
      </span>
    );
  };

  /** 延後到之後期別的列：金額照樣是帳戶異動，下方標出入帳期別 */
  const renderDeferredAmount = (tx: Transaction) => (
    <span className="flex shrink-0 flex-col items-end">
      <Money
        amount={ledgerById.get(tx.id)?.delta ?? 0}
        currency={currency}
        className="text-sm font-medium"
      />
      <ForeignSpendNote tx={tx} currency={currency} />
      <span className="text-xs text-muted-foreground">入 {periodLabelOf(tx)} 期</span>
    </span>
  );

  const renderUndeferAction = (tx: Transaction) => (
    <div className="shrink-0 pr-2">
      <Button variant="ghost" size="sm" disabled={saving} onClick={() => undefer(tx)}>
        取消延後
      </Button>
    </div>
  );

  const renderRowAction = (tx: Transaction) => {
    const deferred = statementDateOf(tx) !== tx.date;
    return (
      <div className="flex shrink-0 flex-col gap-1 pr-2">
        <Button
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => defer(tx)}
          aria-label="延後一期入帳"
        >
          延後
        </Button>
        {deferred && (
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => undefer(tx)}
            className="text-xs"
          >
            取消延後
          </Button>
        )}
      </div>
    );
  };

  const isMain = currency === appConfig.defaultCurrency;
  // 對帳模式不列繳款：繳款不在對帳範圍（statementReconcileStats 也不算）
  const listed = reconcileMode ? reconcilableTransactions(account.id, details) : details;
  const groups = groupTransactionsByDay(listed, () => isMain);
  const reconciledIds = reconcileMode
    ? new Set(listed.filter((t) => t.reconciled === true).map((t) => t.id))
    : undefined;

  return (
    <>
      <PeriodPicker
        statement={statement}
        onOlder={older ? () => setPicked(older) : undefined}
        onNewer={newer ? () => setPicked(newer) : undefined}
      />

      {reconcileMode ? (
        <ReconcileStats
          stats={stats}
          statement={statement}
          currency={currency}
          onDone={() => setReconcileMode(false)}
        />
      ) : (
        <StatementSummary
          statement={statement}
          stats={stats}
          currency={currency}
          onReconcile={() => setReconcileMode(true)}
        />
      )}

      {saveError && (
        <p role="alert" className="text-sm text-destructive">
          儲存失敗：{saveError}
        </p>
      )}

      {!reconcileMode && (
        <section aria-label="繳款紀錄" className="space-y-2">
          <SectionHeader
            title="繳款紀錄"
            action={
              // 已有繳款就不再提示新增；要補繳可從記帳表單新增轉帳
              payments.length === 0 && (
                <Button variant="ghost" size="sm" onClick={addPayment}>
                  <Plus /> 新增
                </Button>
              )
            }
          />
          {autopayHint && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
              {autopayHint}
            </p>
          )}
          {payments.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">
              還沒有繳款
            </p>
          ) : (
            <DailyTransactionList
              groups={groupTransactionsByDay(payments, () => false)}
              accountsById={accountsById}
              categoriesById={categoriesById}
              projectsById={projectsById}
              renderAmount={renderAmount}
            />
          )}
        </section>
      )}

      <section aria-label="本期明細" className="space-y-2">
        <SectionHeader
          title="明細"
          note={`${listed.length} 筆`}
          action={
            // 對帳中由上方 sticky 的對帳統計「完成」離開，這裡改放全部選取／全部取消
            reconcileMode ? (
              <div className="flex shrink-0 items-center gap-1">
                {stats.reconciledCount < stats.totalCount && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => setAllReconciled(true)}
                  >
                    全部選取
                  </Button>
                )}
                {stats.reconciledCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => setAllReconciled(false)}
                  >
                    全部取消
                  </Button>
                )}
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setReconcileMode(true)}>
                對帳
              </Button>
            )
          }
        />
        {listed.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {reconcileMode ? "這期沒有要對帳的交易" : "這期沒有交易"}
          </p>
        ) : (
          <DailyTransactionList
            groups={groups}
            accountsById={accountsById}
            categoriesById={categoriesById}
            projectsById={projectsById}
            renderAmount={renderAmount}
            selectedIds={reconciledIds}
            onSelect={reconcileMode ? toggleOne : undefined}
            onToggleDay={reconcileMode ? toggleDay : undefined}
            renderRowAction={reconcileMode ? renderRowAction : undefined}
          />
        )}

        {deferredOut.length > 0 && (
          <div className="space-y-2 pt-2">
            <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden />
              已延後到之後期別入帳（不計入本期）
            </p>
            <DailyTransactionList
              flat
              groups={[
                {
                  date: "deferred",
                  transactions: deferredOut,
                  subtotal: { income: 0, expense: 0, net: 0 },
                },
              ]}
              accountsById={accountsById}
              categoriesById={categoriesById}
              projectsById={projectsById}
              renderAmount={renderDeferredAmount}
              renderRowAction={renderUndeferAction}
            />
          </div>
        )}
      </section>
    </>
  );
}

function SectionHeader({
  title,
  note,
  action,
}: {
  title: string;
  note?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-1">
      <h2 className="flex items-baseline gap-2 text-sm font-semibold">
        {title}
        {note && <span className="text-xs font-normal text-muted-foreground">{note}</span>}
      </h2>
      {action}
    </div>
  );
}

/** ‹ 11/16–12/15 ›：左邊較早、右邊較新；到頭就停用 */
function PeriodPicker({
  statement,
  onOlder,
  onNewer,
}: {
  statement: CreditCardStatement;
  onOlder?: () => void;
  onNewer?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" size="icon" onClick={onOlder} disabled={!onOlder} aria-label="上一期">
        <ChevronLeft />
      </Button>
      <div className="min-w-0 text-center" aria-live="polite">
        <p className="text-lg font-semibold tabular-nums">
          {shortDate(statement.start)}–{shortDate(statement.end)}
        </p>
        <p className="text-xs text-muted-foreground">{formatMonthHeading(statement.month)}帳單</p>
      </div>
      <Button variant="ghost" size="icon" onClick={onNewer} disabled={!onNewer} aria-label="下一期">
        <ChevronRight />
      </Button>
    </div>
  );
}

/** 帳單摘要：繳款日、待繳款金額，下方兩列：新增花費、應繳、對帳筆數／上期欠款、已繳、剩餘帳款 */
function StatementSummary({
  statement,
  stats,
  currency,
  onReconcile,
}: {
  statement: CreditCardStatement;
  stats: StatementReconcileStats;
  currency: string;
  onReconcile: () => void;
}) {
  const isOpen = statement.status === "open";
  return (
    <section aria-label="帳單摘要" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{statement.dueDate ? `繳款日 ${shortDate(statement.dueDate)}` : "未設定繳款日"}</span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 font-medium whitespace-nowrap",
            STATUS_CLASS[statement.status],
          )}
        >
          {STATUS_LABEL[statement.status]}
        </span>
      </div>

      <div>
        <p className="text-xs text-muted-foreground">
          {isOpen ? `目前累計（${shortDate(statement.end)} 結帳）` : "待繳款金額"}
        </p>
        <Money
          amount={isOpen ? statement.closingDebt : statement.unpaid}
          currency={currency}
          flow="out"
          className={cn(
            "block text-2xl font-semibold",
            statement.status === "overdue" && "text-destructive",
          )}
        />
      </div>

      <dl className="grid grid-cols-3 gap-x-3 gap-y-3 border-t pt-3 text-sm">
        <Stat label="新增花費" amount={statement.newCharges} currency={currency} out />
        <Stat label="應繳金額" amount={statement.amountDue} currency={currency} out strong />
        <div>
          <dt className="text-xs text-muted-foreground">對帳筆數</dt>
          <dd>
            <button
              type="button"
              onClick={onReconcile}
              className="font-medium text-primary tabular-nums underline-offset-2 hover:underline"
            >
              {stats.reconciledCount}/{stats.totalCount}
            </button>
          </dd>
        </div>
        <Stat label="上期欠款" amount={statement.previousDebt} currency={currency} out />
        <Stat label="已繳金額" amount={statement.paid} currency={currency} />
        <Stat label="剩餘帳款" amount={statement.unpaid} currency={currency} out strong />
      </dl>
    </section>
  );
}

function Stat({
  label,
  amount,
  currency,
  strong,
  out,
}: {
  label: string;
  amount: number;
  currency: string;
  strong?: boolean;
  /** 欠款類金額（正數代表欠），顯示成「-」 */
  out?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <Money
          amount={amount}
          currency={currency}
          flow={out ? "out" : "in"}
          className={cn("break-all", strong && "font-semibold")}
        />
      </dd>
    </div>
  );
}

/** 對帳模式的統計，sticky 在標題列下方，捲到明細時仍看得到 */
function ReconcileStats({
  stats,
  statement,
  currency,
  onDone,
}: {
  stats: StatementReconcileStats;
  statement: CreditCardStatement;
  currency: string;
  onDone: () => void;
}) {
  const allDone = stats.totalCount > 0 && stats.reconciledCount === stats.totalCount;
  return (
    <section
      aria-label="對帳統計"
      className="sticky top-[calc(env(safe-area-inset-top)+3.3rem)] z-20 space-y-3 rounded-xl border border-primary/30 bg-card p-4 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">
          對帳中
          <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
            已對帳 {stats.reconciledCount}/{stats.totalCount} 筆
          </span>
        </p>
        <Button size="sm" onClick={onDone}>
          完成
        </Button>
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <Stat label="已對帳金額" amount={stats.reconciledAmount} currency={currency} strong />
        <Stat label="未對帳金額" amount={stats.unreconciledAmount} currency={currency} />
        <Stat label="應繳金額" amount={statement.amountDue} currency={currency} />
      </dl>
      {allDone && <p className="text-xs text-primary">本期交易都對帳完成</p>}
    </section>
  );
}
