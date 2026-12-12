import type { ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money } from "@/components/Money/Money";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  describeTransaction,
  formatDayHeading,
  type DailyGroup,
} from "@/project-library/dataTransfer/dailyGroups";
import type { Account, Category, ID, Transaction } from "@/project-library/interface/ledger";

export interface DailyTransactionListProps {
  groups: readonly DailyGroup[];
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  /** 點一筆交易；L04 傳入後開啟編輯，省略時列項目不可點 */
  onSelect?: (tx: Transaction) => void;
  /**
   * 取代每列右側的金額（A06 帳戶明細：帶正負號的帳戶異動 + 該筆之後的餘額）。
   * 省略時照舊顯示交易金額。
   */
  renderAmount?: (tx: Transaction) => ReactNode;
  /** 日期標題加上年份；L02 搜尋結果跨年或不是今年時開啟 */
  showYear?: boolean;
}

/**
 * 依日期分組的交易列表（L01）。資料由外層查好、分好組再傳入，
 * 這裡只排版，L02 篩選結果、A06 帳戶明細也能直接重用。
 */
export function DailyTransactionList({
  groups,
  accountsById,
  categoriesById,
  onSelect,
  renderAmount,
  showYear,
}: DailyTransactionListProps) {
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
                <TransactionRow
                  tx={tx}
                  accountsById={accountsById}
                  categoriesById={categoriesById}
                  onSelect={onSelect}
                  renderAmount={renderAmount}
                />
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
  const d = describeTransaction(tx, accountsById, categoriesById);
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
        <Money
          amount={tx.amount}
          currency={d.currency ?? appConfig.defaultCurrency}
          tone={tx.type}
          showPlus={tx.type === "income"}
          className="shrink-0 text-sm font-medium"
        />
      )}
    </>
  );
  const rowClass = "flex w-full items-center gap-3 px-3 py-2.5 text-left";
  // 結構先做成可點擊：L04 傳入 onSelect 就變成按鈕，不必改排版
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
