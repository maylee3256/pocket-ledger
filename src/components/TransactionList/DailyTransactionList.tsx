"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRight, Check } from "lucide-react";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import { Money, type MoneyFlow } from "@/components/Money/Money";
import { ForeignSpendNote } from "./ForeignSpendNote";
import { RefundSheet } from "@/components/Transaction/RefundSheet";
import { useDeleteTransaction } from "@/components/Transaction/TransactionDeletionProvider";
import { useTransactionForm } from "@/components/Transaction/TransactionFormProvider";
import { useRefundOriginals } from "@/components/Transaction/useRefundOriginals";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import { transactionColor } from "@/project-library/dataTransfer/categoryColors";
import {
  describeTransaction,
  formatDayHeading,
  type DailyGroup,
} from "@/project-library/dataTransfer/dailyGroups";
import type {
  Account,
  Category,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";
import { SwipeToDelete } from "./SwipeToDelete";

export interface DailyTransactionListProps {
  groups: readonly DailyGroup[];
  /**
   * 不分日期、照 groups 給的順序列成一張卡片，每列副標題前面加日期（例如報表的支出 TOP 3）。
   * 日期標題、選取模式在這個模式下不顯示。
   */
  flat?: boolean;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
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
  /**
   * L05 選取模式：有給就是選取模式，列前顯示勾選狀態、關掉左滑，點一下交給 onSelect（切換選取）。
   * 跟 onSelect 一起傳。
   */
  selectedIds?: ReadonlySet<ID>;
  /** 選取模式下日期標題的「全選／取消」：切換當日全部交易 */
  onToggleDay?: (group: DailyGroup) => void;
  /**
   * 每列右邊另外的動作（例如信用卡對帳的「延後」、延後列的「取消延後」）。放在列的按鈕外面，
   * 點它不會切換選取、也不會開修改；回傳 null 就不顯示。有給時這些列不能左滑刪除。
   */
  renderRowAction?: (tx: Transaction) => ReactNode;
}

/**
 * 依日期分組的交易列表（L01）。資料由外層查好、分好組再傳入，
 * 這裡負責排版與列互動（L04 點擊編輯、左滑刪除）。
 * L05 選取模式（selectedIds）時改成點一下勾選、不能左滑，日期標題多一個「全選／取消」。
 * 刪除後由 notifyChanged 觸發外層重新查詢，這裡不另存資料。
 */
export function DailyTransactionList({
  groups,
  flat,
  accountsById,
  categoriesById,
  projectsById,
  onSelect,
  renderAmount,
  showYear,
  interactive = true,
  selectedIds,
  onToggleDay,
  renderRowAction,
}: DailyTransactionListProps) {
  const openTransactionForm = useTransactionForm();
  const deleteTransaction = useDeleteTransaction();
  // 同時只開一列；開著時點列表外、捲動頁面都會收回
  const [openId, setOpenId] = useState<ID>();
  // T12：點退款開「修改退款」，不開記帳表單（退款的分類跟著原支出，記帳表單的規則不適用）
  const [refundSheet, setRefundSheet] = useState<{ key: number; refund: Transaction }>();
  const [refundOpen, setRefundOpen] = useState(false);
  const originals = useRefundOriginals(groups.flatMap((g) => g.transactions));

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
    ? (onSelect ??
      ((tx: Transaction) => {
        if (!tx.refundOfId) return openTransactionForm({ transaction: tx });
        setRefundSheet((s) => ({ key: (s?.key ?? 0) + 1, refund: tx }));
        setRefundOpen(true);
      }))
    : undefined;

  const renderRow = (tx: Transaction) => (
    <li key={tx.id}>
      {interactive && (selectedIds || renderRowAction) ? (
        <div className="flex items-center">
          <div className="min-w-0 flex-1">
            <TransactionRow
              tx={tx}
              accountsById={accountsById}
              categoriesById={categoriesById}
              projectsById={projectsById}
              original={tx.refundOfId ? originals.get(tx.refundOfId) : undefined}
              onSelect={select}
              renderAmount={renderAmount}
              showDate={flat}
              selected={selectedIds?.has(tx.id)}
            />
          </div>
          {renderRowAction?.(tx)}
        </div>
      ) : interactive ? (
        <SwipeToDelete
          rowId={tx.id}
          open={openId === tx.id}
          onOpenChange={(open) =>
            setOpenId((current) => (open ? tx.id : current === tx.id ? undefined : current))
          }
          onDelete={() => deleteTransaction(tx)}
          deleteLabel={`刪除${describeTransaction(tx, accountsById, categoriesById, projectsById).title}`}
        >
          <TransactionRow
            tx={tx}
            accountsById={accountsById}
            categoriesById={categoriesById}
            projectsById={projectsById}
            original={tx.refundOfId ? originals.get(tx.refundOfId) : undefined}
            onSelect={select}
            renderAmount={renderAmount}
            showDate={flat}
          />
        </SwipeToDelete>
      ) : (
        <TransactionRow
          tx={tx}
          accountsById={accountsById}
          categoriesById={categoriesById}
          projectsById={projectsById}
          original={tx.refundOfId ? originals.get(tx.refundOfId) : undefined}
          renderAmount={renderAmount}
          showDate={flat}
        />
      )}
    </li>
  );

  return (
    <div className="space-y-4">
      {flat ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {groups.flatMap((g) => g.transactions).map(renderRow)}
        </ul>
      ) : (
        groups.map((group) => (
          <section
            key={group.date}
            aria-label={formatDayHeading(group.date, { showYear })}
            // 畫面外的日期組先不排版，一個月幾百筆在 iPhone 上捲動仍順
            className="[contain-intrinsic-size:auto_12rem] [content-visibility:auto]"
          >
            <DayHeader
              group={group}
              showYear={showYear}
              selectedIds={selectedIds}
              onToggleDay={onToggleDay}
            />
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {group.transactions.map(renderRow)}
            </ul>
          </section>
        ))
      )}
      {refundSheet && (
        <RefundSheet
          key={refundSheet.key}
          open={refundOpen}
          onOpenChange={setRefundOpen}
          refund={refundSheet.refund}
        />
      )}
    </div>
  );
}

function DayHeader({
  group,
  showYear,
  selectedIds,
  onToggleDay,
}: {
  group: DailyGroup;
  showYear?: boolean;
  selectedIds?: ReadonlySet<ID>;
  onToggleDay?: (group: DailyGroup) => void;
}) {
  const { income, expense } = group.subtotal;
  const currency = appConfig.defaultCurrency;
  const heading = formatDayHeading(group.date, { showYear });
  const allSelected = !!selectedIds && group.transactions.every((t) => selectedIds.has(t.id));
  return (
    <div className="flex items-baseline justify-between gap-2 px-1 pb-1.5 text-xs text-muted-foreground">
      <h2 className="font-medium">{heading}</h2>
      {selectedIds && onToggleDay && (
        <button
          type="button"
          onClick={() => onToggleDay(group)}
          aria-label={`${allSelected ? "取消選取" : "全選"}${heading}`}
          className="-my-1 mr-auto rounded px-1.5 py-1 font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {allSelected ? "取消" : "全選"}
        </button>
      )}
      <p className="flex gap-3">
        {/* T12：只有退款的日子淨支出是負的，照樣顯示 */}
        {expense !== 0 && (
          <span>
            支出 <Money amount={expense} currency={currency} tone="expense" />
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
  projectsById,
  original,
  onSelect,
  renderAmount,
  selected,
  showDate,
}: {
  tx: Transaction;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
  projectsById: ReadonlyMap<ID, Project>;
  /** T12：退款的原支出（讀到才有），副標題標出是哪一筆的退款 */
  original?: Transaction;
  onSelect?: (tx: Transaction) => void;
  renderAmount?: (tx: Transaction) => ReactNode;
  /** 選取模式（L05）才有值 */
  selected?: boolean;
  /** 副標題前面加日期（flat 模式，沒有日期標題時） */
  showDate?: boolean;
}) {
  const d = describeTransaction(
    tx,
    accountsById,
    categoriesById,
    projectsById,
    appConfig.defaultCurrency,
  );
  const isTransfer = tx.type === "transfer";
  const content = (
    <>
      {selected !== undefined && (
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-muted-foreground/50",
          )}
        >
          {selected && <Check className="size-3.5" strokeWidth={3} />}
        </span>
      )}
      <CategoryBadge color={transactionColor(tx, accountsById, categoriesById)} className="size-9">
        {isTransfer ? (
          <ArrowLeftRight className="size-4" aria-hidden />
        ) : (
          <CategoryIcon name={d.icon} className="size-4" />
        )}
      </CategoryBadge>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium" title={d.fullTitle}>
          {tx.refundOfId && (
            <span className="shrink-0 rounded bg-primary/10 px-1 text-[0.6875rem] leading-4 font-medium text-primary">
              退款
            </span>
          )}
          <span className="truncate">
            {d.title}
            {tx.note ? `・${tx.note}` : ""}
          </span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {showDate && `${shortDate(tx.date)}・`}
          {tx.refundOfId && original && `${refundOfLabel(original)}・`}
          {/* {tx.time ? `${tx.time}・` : ""} */}
          {d.accountLabel}
          {d.projectLabel ? `・${d.projectLabel}` : ""}
        </span>
      </span>
      {renderAmount ? (
        renderAmount(tx)
      ) : (
        <span className="flex shrink-0 flex-col items-end">
          <Money
            amount={tx.amount}
            currency={d.currency ?? appConfig.defaultCurrency}
            flow={txFlow(tx.type)}
            className="text-sm font-medium"
          />
          {d.secondary && (
            // T13：外幣收支下方是換算的主幣別（約），跨幣別轉帳是轉入金額
            <span className="text-xs text-muted-foreground">
              {d.secondary.approx ? "≈ " : "→ "}
              <Money
                amount={d.secondary.amount}
                currency={d.secondary.currency}
                flow={d.secondary.approx ? txFlow(tx.type) : "none"}
              />
            </span>
          )}
          {d.missingRate && <span className="text-xs text-muted-foreground">缺匯率・未計入</span>}
          <ForeignSpendNote tx={tx} currency={d.currency ?? appConfig.defaultCurrency} />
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
      aria-pressed={selected}
      className={cn(
        rowClass,
        "touch-manipulation transition-colors outline-none focus-visible:bg-muted active:bg-muted",
        selected && "bg-primary/5",
      )}
    >
      {content}
    </button>
  );
}

/** flat 模式副標題的日期：今年「11/20」，其他年份「2025/11/20」 */
function shortDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return y === new Date().getFullYear() ? `${m}/${d}` : `${y}/${m}/${d}`;
}

/** 退款列的副標題開頭：「退 11/20 球鞋」（原支出的日期與備註）；原支出讀取中或已不在時不顯示 */
function refundOfLabel(original: Transaction): string {
  const [, m, d] = original.date.split("-").map(Number);
  return `退 ${m}/${d}${original.note ? ` ${original.note}` : " 那筆"}`;
}

/** 交易列的金額方向：支出「-」、收入「+」、轉帳不帶正負號 */
function txFlow(type: Transaction["type"]): MoneyFlow {
  return type === "expense" ? "out" : type === "income" ? "in" : "none";
}
