"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useToast } from "@/components/Toast/ToastProvider";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  createUndoSlot,
  deletionMessage,
  UNDO_WINDOW_MS,
} from "@/project-library/dataTransfer/transactionDeletion";
import {
  deleteTransactionWithFee,
  restoreDeletedTransactions,
  type DeletedTransactions,
} from "@/project-library/fetcher/transactionDeletion";
import type { Transaction } from "@/project-library/interface/ledger";

/** 回傳是否刪掉了（失敗或已不存在時 false） */
type DeleteTransaction = (tx: Transaction) => Promise<boolean>;

const TransactionDeletionContext = createContext<DeleteTransaction | null>(null);

/**
 * 刪除交易的唯一入口（L04），掛在 AppShell：列表左滑、編輯表單的「刪除」都走這裡，
 * 「只保留最後一次刪除的復原」才是全 App 一致的。
 *
 * 流程：刪除（轉帳連同手續費）→ notifyChanged → toast「已刪除…」＋「復原」。
 * 復原只在 toast 顯示期間（UNDO_WINDOW_MS）有效；新的刪除會取代前一個，前一個就不能再復原。
 */
export function TransactionDeletionProvider({ children }: { children: ReactNode }) {
  const { source, notifyChanged } = useLedgerSource();
  const { show } = useToast();
  const [slot] = useState(() => createUndoSlot<DeletedTransactions>());

  const undo = useCallback(
    async (token: number) => {
      const deleted = slot.take(token);
      if (!deleted) return;
      try {
        await restoreDeletedTransactions(source, deleted);
        notifyChanged();
        show({ message: "已復原" });
      } catch (e) {
        console.error("復原失敗", e);
        show({ message: "復原失敗" });
      }
    },
    [slot, source, notifyChanged, show],
  );

  const remove = useCallback<DeleteTransaction>(
    async (tx) => {
      let deleted: DeletedTransactions | undefined;
      try {
        deleted = await deleteTransactionWithFee(source, tx.id);
      } catch (e) {
        console.error("刪除失敗", e);
        show({ message: "刪除失敗，資料沒有變更" });
        return false;
      }
      // 已不存在也通知：畫面上那筆是舊資料，重查後就會消失
      notifyChanged();
      if (!deleted) return false;
      const token = slot.put(deleted);
      show({
        message: deletionMessage(deleted.transactions),
        action: { label: "復原", onClick: () => void undo(token) },
        duration: UNDO_WINDOW_MS,
      });
      return true;
    },
    [slot, source, notifyChanged, show, undo],
  );

  return (
    <TransactionDeletionContext.Provider value={remove}>
      {children}
    </TransactionDeletionContext.Provider>
  );
}

/** 刪除一筆交易（轉帳連同手續費），並顯示可復原的提示 */
export function useDeleteTransaction(): DeleteTransaction {
  const remove = useContext(TransactionDeletionContext);
  if (!remove) throw new Error("useDeleteTransaction 必須在 TransactionDeletionProvider 內使用");
  return remove;
}
