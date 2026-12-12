import type { TransactionQuery } from "../fetcher/LedgerSource";
import type { Transaction } from "../interface/ledger";

/**
 * 交易查詢規則的純函式。Dexie 版與記憶體版共用，
 * 確保兩種實作對同一個查詢回傳完全相同的結果。
 */

/** from / to 皆為含頭含尾的 ISO 日期；accountId 同時比對轉出與轉入帳戶，轉帳兩邊帳戶都看得到 */
export function matchesTransactionQuery(tx: Transaction, query: TransactionQuery = {}): boolean {
  if (query.from && tx.date < query.from) return false;
  if (query.to && tx.date > query.to) return false;
  if (query.accountId && tx.accountId !== query.accountId && tx.toAccountId !== query.accountId) {
    return false;
  }
  const keyword = query.keyword?.trim().toLowerCase();
  if (keyword && !(tx.note ?? "").toLowerCase().includes(keyword)) return false;
  return true;
}

/**
 * 新的在前。規則（T05 起）：
 * 1. 日期遞減。
 * 2. 同日：有時間（time）的排在沒時間的前面，有時間的依時間遞減（HH:mm 補零，字串比較即可）。
 *    沒時間的多半是 T05 之前的舊資料或刻意不填時間，不知道發生在當天何時，
 *    統一放在當天有時間的交易之後，不跟有時間的交錯，畫面才不會跳來跳去。
 * 3. 時間相同、或兩筆都沒時間：依建立時間（createdAt）遞減，也就是 T05 之前的排序。
 * 4. 最後用 id 讓順序穩定。
 */
export function compareTransactionsDesc(a: Transaction, b: Transaction): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.time !== b.time) {
    if (a.time === undefined) return 1;
    if (b.time === undefined) return -1;
    return a.time < b.time ? 1 : -1;
  }
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function filterAndSortTransactions(
  txs: readonly Transaction[],
  query?: TransactionQuery,
): Transaction[] {
  return txs.filter((tx) => matchesTransactionQuery(tx, query)).sort(compareTransactionsDesc);
}

/** 帳戶、分類依 sortOrder 遞增，相同時用 id 讓順序穩定 */
export function compareBySortOrder<T extends { id: string; sortOrder: number }>(
  a: T,
  b: T,
): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
