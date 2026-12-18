import {
  planBatchAccountChange,
  planBatchCategoryChange,
  planBatchDeletion,
  type BatchDeletionPlan,
  type BatchEditPlan,
} from "../dataTransfer/batchEdit";
import type { ID } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";

/**
 * 批次編輯（L05）的執行：從資料庫重讀 → dataTransfer/batchEdit.ts 決定要寫什麼 → 一次 saveTransactions。
 *
 * 「批次操作在單一資料庫交易內完成」：每種操作最多呼叫一次 saveTransactions（Dexie 版是單一 rw 交易），
 * 任一筆不合法（目標分類／帳戶不合法丟 BatchEditError、交易金額不合法丟 LedgerIntegrityError）就整批不寫。
 * 重讀是因為手續費要靠掃描找（feeForTransferId 沒有索引），而且復原用的必須是資料庫裡的最新版本。
 * 沒有要寫的（全部略過）就不呼叫 saveTransactions。呼叫端寫入後要 notifyChanged()。
 */

export async function batchChangeCategory(
  source: LedgerSource,
  ids: readonly ID[],
  categoryId: ID,
  now: number = Date.now(),
): Promise<BatchEditPlan> {
  const [transactions, categories] = await Promise.all([
    source.listTransactions(),
    source.listCategories(),
  ]);
  const plan = planBatchCategoryChange(ids, transactions, categories, categoryId, now);
  if (plan.updated.length > 0) await source.saveTransactions(plan.updated);
  return plan;
}

export async function batchChangeAccount(
  source: LedgerSource,
  ids: readonly ID[],
  accountId: ID,
  now: number = Date.now(),
): Promise<BatchEditPlan> {
  const [transactions, accounts] = await Promise.all([
    source.listTransactions(),
    source.listAccounts(),
  ]);
  const plan = planBatchAccountChange(ids, transactions, accounts, accountId, now);
  // X08 解除銷帳時，銷帳差額跟改帳戶同一次刪除
  const deleteIds = plan.deleteIds ?? [];
  if (plan.updated.length > 0 || deleteIds.length > 0) {
    await source.saveTransactions(plan.updated, { deleteIds });
  }
  return plan;
}

/** 轉帳連同手續費；刪掉的原樣在 plan.removed，交給 restoreDeletedTransactions 復原 */
export async function batchDeleteTransactions(
  source: LedgerSource,
  ids: readonly ID[],
): Promise<BatchDeletionPlan> {
  const plan = planBatchDeletion(ids, await source.listTransactions());
  if (plan.deleteIds.length > 0) {
    await source.saveTransactions(plan.updated, { deleteIds: plan.deleteIds });
  }
  return plan;
}
