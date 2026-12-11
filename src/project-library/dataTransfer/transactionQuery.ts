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

/** 新的在前：日期遞減，同日依建立時間遞減，最後用 id 讓順序穩定 */
export function compareTransactionsDesc(a: Transaction, b: Transaction): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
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
