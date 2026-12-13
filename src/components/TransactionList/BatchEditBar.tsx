"use client";

import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Tag, Trash2, WalletCards } from "lucide-react";
import {
  BottomSheet,
  BottomSheetBody,
  BottomSheetFooter,
} from "@/components/BottomSheet/BottomSheet";
import { CategoryBadge } from "@/components/Category/CategoryBadge";
import { CategoryIcon } from "@/components/Category/CategoryIcon";
import {
  useDeleteTransactions,
  useOfferUndo,
} from "@/components/Transaction/TransactionDeletionProvider";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { selectableAccounts } from "@/project-library/dataTransfer/accounts";
import {
  BatchEditError,
  batchEditMessage,
  type BatchEditPlan,
} from "@/project-library/dataTransfer/batchEdit";
import { selectableCategories } from "@/project-library/dataTransfer/categories";
import { batchChangeAccount, batchChangeCategory } from "@/project-library/fetcher/batchEdit";
import type {
  Account,
  Category,
  CategoryKind,
  ID,
  Transaction,
} from "@/project-library/interface/ledger";
import { useToast } from "@/components/Toast/ToastProvider";
import type { TransactionSelection } from "./useTransactionSelection";

type OpenSheet = "category" | "account" | "delete" | undefined;

/**
 * L05 選取模式的底部操作列（首頁、搜尋頁共用）：已選筆數、全選／全不選、完成，
 * 以及改分類、改帳戶、刪除。蓋在底部分頁列上，選取時不會誤點到分頁或「記一筆」。
 *
 * 規則（略過哪些、手續費跟著走、整批不合法不寫）都在 dataTransfer/batchEdit.ts；
 * 這裡只負責選目標、執行、notifyChanged、顯示結果與「復原」。三種操作都可復原一次。
 * 操作完成就離開選取模式，提示才不會被操作列擋住。
 */
export function BatchEditBar({
  selection,
  transactions,
  accounts,
  categories,
  selectAllLabel,
}: {
  selection: TransactionSelection;
  /** 畫面上的交易（全選的範圍、預覽會略過幾筆） */
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  categories: readonly Category[];
  /** 例如「全選本月」 */
  selectAllLabel: string;
}) {
  const [openSheet, setOpenSheet] = useState<OpenSheet>();
  const { selectedIds } = selection;
  const count = selectedIds.size;
  const selected = transactions.filter((t) => selectedIds.has(t.id));
  const allSelected = transactions.length > 0 && count === transactions.length;
  const sheetProps = (sheet: Exclude<OpenSheet, undefined>) => ({
    open: openSheet === sheet,
    onOpenChange: (open: boolean) => setOpenSheet(open ? sheet : undefined),
    onDone: () => {
      setOpenSheet(undefined);
      selection.exit();
    },
    selected,
  });

  return (
    <>
      {/* 操作列是 fixed，列表底部留出它比分頁列多出的高度，最後一筆才點得到 */}
      <div aria-hidden className="h-12" />
      <div
        role="toolbar"
        aria-label="批次編輯"
        className="fixed inset-x-0 bottom-0 z-50 border-t bg-background pb-safe"
      >
        <div className="mx-auto max-w-md px-3 pt-1.5 pb-2">
          <div className="flex items-center gap-1">
            <p className="flex-1 text-sm font-medium" aria-live="polite">
              已選 {count} 筆
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="text-primary"
              disabled={transactions.length === 0}
              onClick={() => selection.toggleMany(transactions)}
            >
              {allSelected ? "全不選" : selectAllLabel}
            </Button>
            <Button variant="ghost" size="sm" className="text-primary" onClick={selection.exit}>
              完成
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <Button
              variant="outline"
              size="lg"
              disabled={count === 0}
              onClick={() => setOpenSheet("category")}
            >
              <Tag /> 改分類
            </Button>
            <Button
              variant="outline"
              size="lg"
              disabled={count === 0}
              onClick={() => setOpenSheet("account")}
            >
              <WalletCards /> 改帳戶
            </Button>
            <Button
              variant="destructive"
              size="lg"
              disabled={count === 0}
              onClick={() => setOpenSheet("delete")}
            >
              <Trash2 /> 刪除
            </Button>
          </div>
        </div>
      </div>

      <BatchCategorySheet {...sheetProps("category")} categories={categories} />
      <BatchAccountSheet {...sheetProps("account")} accounts={accounts} />
      <BatchDeleteSheet {...sheetProps("delete")} />
    </>
  );
}

interface BatchSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 執行成功（含全部略過）後呼叫：關表單、離開選取模式 */
  onDone: () => void;
  selected: readonly Transaction[];
}

/**
 * 執行批次改分類／帳戶：成功 → notifyChanged → 提示結果＋復原；
 * 整批不合法（BatchEditError）顯示原因、留在表單；其他失敗資料沒變，同樣留在表單。
 */
function useRunBatchEdit(field: "分類" | "帳戶", onDone: () => void) {
  const { notifyChanged } = useLedgerSource();
  const offerUndo = useOfferUndo();
  const { show } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<BatchEditPlan>) => {
    if (busy) return;
    setBusy(true);
    try {
      const plan = await action();
      if (plan.updated.length > 0) notifyChanged();
      offerUndo(batchEditMessage(field, plan), plan.previous);
      onDone();
    } catch (e) {
      console.error(`批次改${field}失敗`, e);
      show({
        message: e instanceof BatchEditError ? e.message : `修改失敗，資料沒有變更`,
      });
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function countBy<T extends string>(items: readonly Transaction[], key: (t: Transaction) => T) {
  const counts = new Map<T, number>();
  for (const t of items) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  return (k: T) => counts.get(k) ?? 0;
}

const KIND_LABEL: Record<CategoryKind, string> = { expense: "支出", income: "收入" };

function BatchCategorySheet({
  open,
  onOpenChange,
  onDone,
  selected,
  categories,
}: BatchSheetProps & { categories: readonly Category[] }) {
  const { source } = useLedgerSource();
  const ids = selected.map((t) => t.id);
  const countType = countBy(selected, (t) => t.type);
  // 預設顯示選到比較多的那一種；混選時另一種與轉帳會略過（見 batchEdit.ts）
  const defaultKind: CategoryKind =
    countType("income") > countType("expense") ? "income" : "expense";
  const [chosenKind, setChosenKind] = useState<CategoryKind>();
  const kind = chosenKind ?? defaultKind;
  const otherKind: CategoryKind = kind === "expense" ? "income" : "expense";
  const { busy, run } = useRunBatchEdit("分類", onDone);
  const tree = selectableCategories(categories, kind);
  const skipped = [
    countType(otherKind) > 0 ? `${KIND_LABEL[otherKind]} ${countType(otherKind)} 筆` : "",
    countType("transfer") > 0 ? `轉帳 ${countType("transfer")} 筆（沒有分類）` : "",
  ].filter(Boolean);

  const apply = (categoryId: ID) => run(() => batchChangeCategory(source, ids, categoryId));

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setChosenKind(undefined);
        onOpenChange(next);
      }}
      title="改分類"
      size="full"
    >
      <BottomSheetBody className="space-y-3">
        <div role="radiogroup" aria-label="分類類型" className="grid grid-cols-2 gap-2">
          {(["expense", "income"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setChosenKind(k)}
              className="h-9 rounded-lg border text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:border-primary aria-checked:bg-primary/10 aria-checked:font-medium aria-checked:text-primary"
            >
              {KIND_LABEL[k]}分類
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          會套用到 {countType(kind)} 筆{KIND_LABEL[kind]}
          {skipped.length > 0 ? `；略過${skipped.join("、")}` : ""}
        </p>
        {tree.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">沒有可選的分類</p>
        ) : (
          <ul aria-label={`${KIND_LABEL[kind]}分類`} className="divide-y rounded-xl border">
            {tree.map(({ category, children }) => (
              <li key={category.id}>
                <OptionButton
                  disabled={busy || countType(kind) === 0}
                  onClick={() => apply(category.id)}
                >
                  <CategoryBadge color={categoryColor(category)} className="size-6">
                    <CategoryIcon name={category.icon} className="size-3.5" />
                  </CategoryBadge>
                  <span className="font-medium">{category.name}</span>
                </OptionButton>
                {children.length > 0 && (
                  <ul className="divide-y border-t">
                    {children.map((child) => (
                      <li key={child.id}>
                        <OptionButton
                          className="pl-10"
                          disabled={busy || countType(kind) === 0}
                          onClick={() => apply(child.id)}
                          aria-label={`${category.name} › ${child.name}`}
                        >
                          <span>{child.name}</span>
                        </OptionButton>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </BottomSheetBody>
    </BottomSheet>
  );
}

function BatchAccountSheet({
  open,
  onOpenChange,
  onDone,
  selected,
  accounts,
}: BatchSheetProps & { accounts: readonly Account[] }) {
  const { source } = useLedgerSource();
  const ids = selected.map((t) => t.id);
  const { busy, run } = useRunBatchEdit("帳戶", onDone);
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const currencies = new Set(
    selected.map((t) => accountById.get(t.accountId)?.currency).filter(Boolean),
  );
  const hasTransfer = selected.some((t) => t.type === "transfer");

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="改帳戶">
      <BottomSheetBody className="space-y-3">
        <ul className="space-y-1 text-xs text-muted-foreground">
          {hasTransfer && <li>轉帳改的是轉出帳戶，轉帳手續費會跟著改；轉入帳戶不變。</li>}
          <li>不會換到幣別不同的帳戶，這些交易會略過。</li>
        </ul>
        <ul aria-label="帳戶" className="divide-y rounded-xl border">
          {selectableAccounts(accounts).map((account) => (
            <li key={account.id}>
              <OptionButton
                disabled={busy}
                onClick={() => run(() => batchChangeAccount(source, ids, account.id))}
              >
                <span className="flex-1 font-medium">{account.name}</span>
                {/* 幣別跟選取的交易都不同時標出來，點了也只會全部略過 */}
                {!currencies.has(account.currency) && (
                  <span className="text-xs text-muted-foreground">{account.currency}</span>
                )}
              </OptionButton>
            </li>
          ))}
        </ul>
      </BottomSheetBody>
    </BottomSheet>
  );
}

function BatchDeleteSheet({ open, onOpenChange, onDone, selected }: BatchSheetProps) {
  const deleteTransactions = useDeleteTransactions();
  const [busy, setBusy] = useState(false);
  const transferCount = selected.filter((t) => t.type === "transfer").length;

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    const plan = await deleteTransactions(selected.map((t) => t.id));
    setBusy(false);
    if (plan) onDone();
  };

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={`刪除 ${selected.length} 筆交易？`}>
      <BottomSheetBody>
        <p className="text-sm text-muted-foreground">
          {transferCount > 0 ? "轉帳的手續費會一起刪除。" : ""}
          刪除後可在提示出現時按「復原」。
        </p>
      </BottomSheetBody>
      <BottomSheetFooter className="flex gap-2">
        <Button variant="outline" size="lg" className="flex-1" onClick={() => onOpenChange(false)}>
          取消
        </Button>
        <Button
          variant="destructive"
          size="lg"
          className="flex-1"
          disabled={busy}
          onClick={() => void confirm()}
        >
          刪除
        </Button>
      </BottomSheetFooter>
    </BottomSheet>
  );
}

function OptionButton({
  className,
  children,
  ...props
}: { children: ReactNode } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:bg-muted active:bg-muted disabled:opacity-60",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
