import { planTransactionDeletion } from "../dataTransfer/transactionDeletion";
import type { ID, Transaction } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";

/** 刪掉的交易原樣；交給 restoreDeletedTransactions 復原 */
export interface DeletedTransactions {
  transactions: Transaction[];
  /** X08：被一起解除銷帳的紀錄原樣，復原時跟 transactions 一起寫回 */
  updatedOriginals?: Transaction[];
}

/**
 * 刪除一筆交易（L04），轉帳連同手續費在同一次寫入刪掉，失敗時兩筆都還在。
 * 先從資料庫重讀全部交易：手續費要靠掃描找（feeForTransferId 沒有索引），
 * 而且留下來復原用的必須是資料庫裡最新的版本，不是畫面上可能過時的那份。
 * 交易已不存在時不寫入，回 undefined。呼叫端寫入後要 notifyChanged()。
 */
export async function deleteTransactionWithFee(
  source: LedgerSource,
  id: ID,
): Promise<DeletedTransactions | undefined> {
  const plan = planTransactionDeletion(id, await source.listTransactions());
  if (!plan) return undefined;
  await source.saveTransactions(plan.updated, { deleteIds: plan.deleteIds });
  return { transactions: plan.removed, updatedOriginals: plan.updatedOriginals };
}

/** 把刪掉的交易原樣寫回（id、createdAt、updatedAt 不變），轉帳與手續費同一次寫入 */
export async function restoreDeletedTransactions(
  source: LedgerSource,
  deleted: DeletedTransactions,
): Promise<void> {
  await source.saveTransactions([...deleted.transactions, ...(deleted.updatedOriginals ?? [])]);
}
