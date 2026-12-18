/**
 * 刪除交易與復原（L04）的規則。畫面與 fetcher 只負責執行，
 * 「要刪哪幾筆」「復原還有沒有效」都在這裡，才能用單元測試鎖住。
 */
import type { ID, Transaction } from "../interface/ledger";
import { releaseDebtClearing } from "./debts";
import { refundsOf } from "./refunds";
import { findDebtSettlement, findTransferFee, transactionTypeLabel } from "./transactions";

export interface TransactionDeletionPlan {
  /** 要刪除的交易（資料庫裡的原樣），復原時原封不動寫回：id、createdAt、updatedAt 都保留 */
  removed: Transaction[];
  /** 傳給 LedgerSource.saveTransactions 的 deleteIds，同一次寫入刪掉 */
  deleteIds: ID[];
  /**
   * X08：刪掉的是已銷帳的紀錄時，同組其他紀錄拿掉銷帳標記（新的樣子，跟刪除同一次寫入）；
   * 銷帳差額放在 removed 裡一起刪。
   */
  updated: Transaction[];
  /** updated 改動前的原樣，復原時跟 removed 一起寫回 */
  updatedOriginals: Transaction[];
}

/**
 * 刪除一筆交易要連帶刪掉哪些：轉帳連同它的手續費支出（T03，deleteTransaction 不會自動處理）；
 * 單獨刪手續費那筆就是一般支出，只刪它自己，轉帳保留。
 * T12：支出連同它的全部退款；單獨刪退款只刪它自己。
 * X07：收款／還款連同它的銷帳差額。
 * transactions 要是資料庫目前的內容（不是畫面上的舊資料），復原才寫得回最新的樣子。
 * 找不到 targetId（例如已在別處刪掉）回 undefined。
 */
export function planTransactionDeletion(
  targetId: ID,
  transactions: readonly Transaction[],
): TransactionDeletionPlan | undefined {
  const target = transactions.find((t) => t.id === targetId);
  if (!target) return undefined;
  const fee = target.type === "transfer" ? findTransferFee(target.id, transactions) : undefined;
  // X07：收款／還款連同它的銷帳差額（留著會變成沒有來由的收支）；單獨刪差額只刪它自己
  const settlement =
    target.type === "transfer" ? findDebtSettlement(target.id, transactions) : undefined;
  // T12：刪支出時它的退款一起刪（留著會變成沒有原交易的負支出），復原時一起寫回
  const refunds = target.type === "expense" ? refundsOf(target.id, transactions) : [];
  const removed = [target, ...(fee ? [fee] : []), ...(settlement ? [settlement] : []), ...refunds];
  // X08：已銷帳的紀錄被刪，整組解除銷帳（差額一起刪，其他筆拿掉標記）
  const ids = new Set(removed.map((t) => t.id));
  const updated: Transaction[] = [];
  const updatedOriginals: Transaction[] = [];
  for (const clearingId of new Set(removed.map((t) => t.debtClearingId).filter((id) => !!id))) {
    const released = releaseDebtClearing(clearingId!, transactions, { skipIds: ids });
    for (const id of released.deleteIds) {
      const t = transactions.find((x) => x.id === id)!;
      removed.push(t);
      ids.add(id);
    }
    updated.push(...released.updated);
    updatedOriginals.push(...released.originals.filter((t) => t.type === "transfer"));
  }
  return { removed, deleteIds: removed.map((t) => t.id), updated, updatedOriginals };
}

/**
 * 刪除後的提示文字。刻意不帶金額：使用者剛滑掉那一筆，知道是哪一筆；
 * 也避免隱藏金額（S03）開啟時從提示露出數字。
 */
export function deletionMessage(removed: readonly Transaction[]): string {
  const [target, ...rest] = removed;
  if (!target) return "已刪除";
  // X08：刪掉已銷帳的紀錄會整組解除銷帳
  if (target.debtClearingId) {
    return `已刪除${transactionTypeLabel(target.type)}，並解除銷帳`;
  }
  if (target.refundOfId) return "已刪除退款";
  const refundCount = rest.filter((t) => t.refundOfId).length;
  const extra =
    refundCount > 0
      ? `（含退款 ${refundCount} 筆）`
      : rest.some((t) => t.settlementForTransferId)
        ? "（含銷帳差額）"
        : rest.length > 0
          ? "（含手續費）"
          : "";
  return `已刪除${transactionTypeLabel(target.type)}${extra}`;
}

/** 復原按鈕的時限（毫秒）；toast 顯示這麼久，VoiceOver 使用者也來得及找到「復原」 */
export const UNDO_WINDOW_MS = 8000;

/**
 * 「可復原一次」的狀態：只記得最後一次刪除。
 * - put：新的刪除取代前一個，前一個就再也不能復原（舊的 token 失效）。
 * - take：token 相符且未過期才交出內容，並立刻清空，按兩次復原也只寫回一次。
 * 過期時間比 toast 多留一點寬限，避免計時器與 Date.now 的誤差讓剛好在最後一刻按下的復原失效。
 */
export interface UndoSlot<T> {
  put(payload: T, now?: number): number;
  take(token: number, now?: number): T | undefined;
  clear(): void;
}

export function createUndoSlot<T>(ttlMs: number = UNDO_WINDOW_MS + 1000): UndoSlot<T> {
  let seq = 0;
  let current: { token: number; payload: T; expiresAt: number } | undefined;
  return {
    put(payload, now = Date.now()) {
      seq += 1;
      current = { token: seq, payload, expiresAt: now + ttlMs };
      return seq;
    },
    take(token, now = Date.now()) {
      if (!current || current.token !== token) return undefined;
      const { payload, expiresAt } = current;
      current = undefined;
      return now <= expiresAt ? payload : undefined;
    },
    clear() {
      current = undefined;
    },
  };
}
