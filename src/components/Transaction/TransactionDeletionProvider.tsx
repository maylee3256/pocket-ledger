"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useToast } from "@/components/Toast/ToastProvider";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  batchDeletionMessage,
  type BatchDeletionPlan,
} from "@/project-library/dataTransfer/batchEdit";
import {
  createUndoSlot,
  deletionMessage,
  UNDO_WINDOW_MS,
} from "@/project-library/dataTransfer/transactionDeletion";
import { batchDeleteTransactions } from "@/project-library/fetcher/batchEdit";
import {
  deleteTransactionWithFee,
  restoreDeletedTransactions,
  type DeletedTransactions,
} from "@/project-library/fetcher/transactionDeletion";
import type { ID, Transaction } from "@/project-library/interface/ledger";

/** 回傳是否刪掉了（失敗或已不存在時 false） */
type DeleteTransaction = (tx: Transaction) => Promise<boolean>;
/** L05 批次刪除；失敗時回 undefined（已提示），成功回刪除計畫（含略過的筆數） */
type DeleteTransactions = (ids: readonly ID[]) => Promise<BatchDeletionPlan | undefined>;
/**
 * L05 批次改分類／帳戶之後，把改之前的原樣交給這裡，顯示 message ＋「復原」。
 * 復原就是把 previous 原封不動寫回（一次 saveTransactions）。previous 是空的就只顯示 message。
 */
type OfferUndo = (message: string, previous: readonly Transaction[]) => void;

interface TransactionDeletionApi {
  remove: DeleteTransaction;
  removeMany: DeleteTransactions;
  offerUndo: OfferUndo;
}

const TransactionDeletionContext = createContext<TransactionDeletionApi | null>(null);

/**
 * 刪除交易與「復原」的唯一入口（L04），掛在 AppShell：列表左滑、編輯表單的「刪除」、
 * L05 批次刪除與批次改分類／帳戶都走這裡，「只保留最後一次操作的復原」才是全 App 一致的。
 *
 * 流程：寫入 → notifyChanged → toast 說明結果＋「復原」。
 * 復原只在 toast 顯示期間（UNDO_WINDOW_MS）有效；新的操作會取代前一個，前一個就不能再復原。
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

  const offerRestore = useCallback(
    (message: string, transactions: readonly Transaction[]) => {
      if (transactions.length === 0) {
        show({ message });
        return;
      }
      const token = slot.put({ transactions: [...transactions] });
      show({
        message,
        action: { label: "復原", onClick: () => void undo(token) },
        duration: UNDO_WINDOW_MS,
      });
    },
    [slot, show, undo],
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
      offerRestore(deletionMessage(deleted.transactions), [
        ...deleted.transactions,
        ...(deleted.updatedOriginals ?? []),
      ]);
      return true;
    },
    [source, notifyChanged, show, offerRestore],
  );

  const removeMany = useCallback<DeleteTransactions>(
    async (ids) => {
      let plan: BatchDeletionPlan;
      try {
        plan = await batchDeleteTransactions(source, ids);
      } catch (e) {
        console.error("批次刪除失敗", e);
        show({ message: "刪除失敗，資料沒有變更" });
        return undefined;
      }
      notifyChanged();
      // 轉帳與手續費、多筆一起放進同一個復原，一次寫回
      offerRestore(batchDeletionMessage(plan), [...plan.removed, ...plan.updatedOriginals]);
      return plan;
    },
    [source, notifyChanged, show, offerRestore],
  );

  const api = useMemo<TransactionDeletionApi>(
    () => ({ remove, removeMany, offerUndo: offerRestore }),
    [remove, removeMany, offerRestore],
  );

  return (
    <TransactionDeletionContext.Provider value={api}>
      {children}
    </TransactionDeletionContext.Provider>
  );
}

function useTransactionDeletionApi(): TransactionDeletionApi {
  const api = useContext(TransactionDeletionContext);
  if (!api) throw new Error("必須在 TransactionDeletionProvider 內使用");
  return api;
}

/** 刪除一筆交易（轉帳連同手續費），並顯示可復原的提示 */
export function useDeleteTransaction(): DeleteTransaction {
  return useTransactionDeletionApi().remove;
}

/** L05 批次刪除（轉帳連同手續費），整批放進同一個復原 */
export function useDeleteTransactions(): DeleteTransactions {
  return useTransactionDeletionApi().removeMany;
}

/** L05 批次改分類／帳戶後提供復原（跟刪除共用「只保留最後一次」） */
export function useOfferUndo(): OfferUndo {
  return useTransactionDeletionApi().offerUndo;
}
