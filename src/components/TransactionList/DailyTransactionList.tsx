"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { useDeleteTransaction } from "@/components/Transaction/TransactionDeletionProvider";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  describeTransaction,
  formatDayHeading,
  type DailyGroup,
} from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, ID, Transaction } from "@/project-library/interface/ledger";
import { SwipeToDelete } from "./SwipeToDelete";

export interface DailyTransactionListProps {
  groups: readonly DailyGroup[];
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  /**
   * 點一筆交易。省略時預設開啟「修改交易」表單（L04）；
   * 想改成別的行為（例如批次選取）時傳入覆蓋。
   */
  onSelect?: (tx: Transaction) => void;
  /**
   * 取代每列右側的金額（A06 帳戶明細：帶正負號的帳戶異動 + 該筆之後的餘額）。
   * 省略時照舊顯示交易金額。
   */
  renderAmount?: (tx: Transaction) => ReactNode;
  /** 日期標題加上年份；L02 搜尋結果跨年或不是今年時開啟 */
  showYear?: boolean;
  /**
   * false：只顯示，不可點也不可滑（例如唯讀的預覽）。預設 true：
   * 點一下編輯、左滑刪除（轉帳連同手續費，可復原），L02 搜尋、A06 帳戶明細直接用即可。
   */
  interactive?: boolean;
}

/**
 * 依日期分組的交易列表（L01）。資料由外層查好、分好組再傳入，
 * 這裡負責排版與列互動（L04 點擊編輯、左滑刪除）。
 * 刪除後由 notifyChanged 觸發外層重新查詢，這裡不另存資料。
 */
export function DailyTransactionList({
  groups,
  accountsById,
  categoriesById,
  onSelect,
  renderAmount,
  showYear,
  interactive = true,
}: DailyTransactionListProps) {
  const openTransactionForm = useTransactionForm();
  const deleteTransaction = useDeleteTransaction();
  // 同時只開一列；開著時點列表外、捲動頁面都會收回
  const [openId, setOpenId] = useState<ID>();

  useEffect(() => {
    if (!openId) return;
    const close = () => setOpenId(undefined);
    const closeIfOutside = (e: PointerEvent) => {
      const row = (e.target as Element | null)?.closest?.("[data-swipe-row]");
      if (row?.getAttribute("data-swipe-row") !== openId) close();
    };
    document.addEventListener("pointerdown", closeIfOutside, true);
    window.addEventListener("scroll", close, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", closeIfOutside, true);
      window.removeEventListener("scroll", close);
    };
  }, [openId]);

  const select = interactive
    ? (onSelect ?? ((tx: Transaction) => openTransactionForm({ transaction: tx })))
    : undefined;

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section
          key={group.date}
          aria-label={formatDayHeading(group.date, { showYear })}
          // 畫面外的日期組先不排版，一個月幾百筆在 iPhone 上捲動仍順
          className="[contain-intrinsic-size:auto_12rem] [content-visibility:auto]"
        >
          <DayHeader group={group} showYear={showYear} />
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {group.transactions.map((tx) => (
              <li key={tx.id}>
                {interactive ? (
                  <SwipeToDelete
                    rowId={tx.id}
                    open={openId === tx.id}
                    onOpenChange={(open) =>
                      setOpenId((current) =>
                        open ? tx.id : current === tx.id ? undefined : current,
                      )
                    }
                    onDelete={() => deleteTransaction(tx)}
                    deleteLabel={`刪除${describeTransaction(tx, accountsById, categoriesById).title}`}
                  >
                    <TransactionRow
                      tx={tx}
                      accountsById={accountsById}
                      categoriesById={categoriesById}
                      onSelect={select}
                      renderAmount={renderAmount}
                    />
                  </SwipeToDelete>
                ) : (
                  <TransactionRow
                    tx={tx}
                    accountsById={accountsById}
                    categoriesById={categoriesById}
                    renderAmount={renderAmount}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function DayHeader({ group, showYear }: { group: DailyGroup; showYear?: boolean }) {
  const { income, expense } = group.subtotal;
  const currency = appConfig.defaultCurrency;
  return (
    <div className="flex items-baseline justify-between px-1 pb-1.5 text-xs text-muted-foreground">
      <h2 className="font-medium">{formatDayHeading(group.date, { showYear })}</h2>
      <p className="flex gap-3">
        {expense > 0 && (
          <span>
            支出 <Money amount={expense} currency={currency} />
          </span>
        )}
        {income > 0 && (
          <span>
            收入 <Money amount={income} currency={currency} tone="income" />
          </span>
        )}
      </p>
    </div>
  );
}

function TransactionRow({
  tx,
  accountsById,
  categoriesById,
  onSelect,
  renderAmount,
}: {
  tx: Transaction;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  onSelect?: (tx: Transaction) => void;
  renderAmount?: (tx: Transaction) => ReactNode;
}) {
  const d = describeTransaction(tx, accountsById, categoriesById, appConfig.defaultCurrency);
  const isTransfer = tx.type === "transfer";
  const content = (
    <>
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          isTransfer ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary",
        )}
      >
        {isTransfer ? (
          <ArrowLeftRight className="size-4" aria-hidden />
        ) : (
          <CategoryIcon name={d.icon} className="size-4" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={d.fullTitle}>
          {d.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {tx.time ? `${tx.time}・` : ""}
          {d.accountLabel}
          {tx.note ? `・${tx.note}` : ""}
        </span>
      </span>
      {renderAmount ? (
        renderAmount(tx)
      ) : (
        <span className="flex shrink-0 flex-col items-end">
          <Money
            amount={tx.amount}
            currency={d.currency ?? appConfig.defaultCurrency}
            tone={tx.type}
            showPlus={tx.type === "income"}
            className="text-sm font-medium"
          />
          {d.secondary && (
            // T13：外幣收支下方是換算的主幣別（約），跨幣別轉帳是轉入金額
            <span className="text-xs text-muted-foreground">
              {d.secondary.approx ? "≈ " : "→ "}
              <Money amount={d.secondary.amount} currency={d.secondary.currency} />
            </span>
          )}
          {d.missingRate && <span className="text-xs text-muted-foreground">缺匯率・未計入</span>}
        </span>
      )}
    </>
  );
  const rowClass = "flex w-full items-center gap-3 px-3 py-2.5 text-left";
  // 沒有 onSelect（interactive={false}）時是純顯示的 div
  if (!onSelect) return <div className={rowClass}>{content}</div>;
  return (
    <button
      type="button"
      onClick={() => onSelect(tx)}
      className={cn(
        rowClass,
        "touch-manipulation transition-colors outline-none focus-visible:bg-muted active:bg-muted",
      )}
    >
      {content}
    </button>
  );
}
