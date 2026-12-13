import type { TransactionQuery } from "../fetcher/LedgerSource";
import type { Account, Category, ID, Transaction } from "../interface/ledger";

/**
 * 交易查詢規則的純函式。Dexie 版與記憶體版共用，
 * 確保兩種實作對同一個查詢回傳完全相同的結果。
 */

/**
 * 查詢要用到的帳戶與分類資料（L02）：分類條件要知道子分類、關鍵字要比對名稱。
 * 交易本身只存 id，所以由資料來源查好傳進來；省略時分類只比對 id 本身、關鍵字只比對備註。
 */
export interface TransactionQueryContext {
  accounts?: readonly Account[];
  categories?: readonly Category[];
}

const normalizeKeyword = (keyword?: string) => keyword?.trim().toLowerCase() ?? "";

/** 這個查詢是否需要帳戶、分類資料；資料來源據此決定要不要多讀兩張表 */
export function queryNeedsContext(query: TransactionQuery = {}): boolean {
  return (query.categoryIds?.length ?? 0) > 0 || normalizeKeyword(query.keyword) !== "";
}

/**
 * 選取的分類 + 以它們為主分類的子分類。分類只有兩層，展開一層就夠；
 * 子分類被選時只算它自己，不會反過來帶進主分類或兄弟分類。
 */
export function expandCategoryIds(
  ids: readonly ID[],
  categories: readonly Category[] = [],
): Set<ID> {
  const selected = new Set(ids);
  const expanded = new Set(ids);
  for (const c of categories) if (c.parentId && selected.has(c.parentId)) expanded.add(c.id);
  return expanded;
}

/**
 * 把查詢編譯成判斷函式：集合與名稱對照只建一次，幾千筆交易逐筆判斷也是 O(1)。
 *
 * - from / to 皆為含頭含尾的 ISO 日期。
 * - accountId、accountIds 同時比對轉出與轉入帳戶，轉帳兩邊帳戶都看得到。
 * - categoryIds 含所選主分類的子分類；轉帳沒有分類，不符合。
 * - projectId（X04）只比對交易本身的 projectId；沒標專案的交易不符合。
 * - tagIds（T06）貼了其中任一個標籤就符合；沒有標籤的交易不符合。
 * - keyword 比對備註、分類名稱（子分類也比對其主分類名稱）、帳戶名稱（含轉入帳戶）。
 *   名稱來自 context，帳戶或分類已刪除時就只剩備註可比對。
 */
export function createTransactionMatcher(
  query: TransactionQuery = {},
  context: TransactionQueryContext = {},
): (tx: Transaction) => boolean {
  const { from, to, projectId } = query;
  const singleAccount = query.accountId ? new Set([query.accountId]) : undefined;
  const accountIds = query.accountIds?.length ? new Set(query.accountIds) : undefined;
  const types = query.types?.length ? new Set(query.types) : undefined;
  const tagIds = query.tagIds?.length ? new Set(query.tagIds) : undefined;
  const categoryIds = query.categoryIds?.length
    ? expandCategoryIds(query.categoryIds, context.categories)
    : undefined;
  const keyword = normalizeKeyword(query.keyword);
  const accountNames = new Map(context.accounts?.map((a) => [a.id, a.name.toLowerCase()]));
  const categoriesById = new Map(context.categories?.map((c) => [c.id, c]));

  const touchesAccount = (tx: Transaction, ids: ReadonlySet<ID>) =>
    ids.has(tx.accountId) || (tx.toAccountId !== undefined && ids.has(tx.toAccountId));

  const matchesKeyword = (tx: Transaction) => {
    if ((tx.note ?? "").toLowerCase().includes(keyword)) return true;
    const names: (string | undefined)[] = [accountNames.get(tx.accountId)];
    if (tx.toAccountId) names.push(accountNames.get(tx.toAccountId));
    const category = tx.categoryId ? categoriesById.get(tx.categoryId) : undefined;
    if (category) {
      names.push(category.name.toLowerCase());
      const parent = category.parentId ? categoriesById.get(category.parentId) : undefined;
      if (parent) names.push(parent.name.toLowerCase());
    }
    return names.some((name) => name?.includes(keyword));
  };

  return (tx) => {
    if (from && tx.date < from) return false;
    if (to && tx.date > to) return false;
    if (singleAccount && !touchesAccount(tx, singleAccount)) return false;
    if (accountIds && !touchesAccount(tx, accountIds)) return false;
    if (projectId !== undefined && tx.projectId !== projectId) return false;
    // T12：退款是負的支出（報表從支出扣掉），篩「支出」時列出、篩「收入」時不列，篩選後的合計才跟報表一致
    if (types && !types.has(tx.refundOfId && tx.type === "income" ? "expense" : tx.type)) {
      return false;
    }
    if (categoryIds && !(tx.categoryId !== undefined && categoryIds.has(tx.categoryId))) {
      return false;
    }
    if (tagIds && !tx.tagIds?.some((id) => tagIds.has(id))) return false;
    if (keyword && !matchesKeyword(tx)) return false;
    return true;
  };
}

/** 單筆判斷；多筆時用 createTransactionMatcher 或 filterAndSortTransactions，條件只編譯一次 */
export function matchesTransactionQuery(
  tx: Transaction,
  query: TransactionQuery = {},
  context?: TransactionQueryContext,
): boolean {
  return createTransactionMatcher(query, context)(tx);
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
  context?: TransactionQueryContext,
): Transaction[] {
  return txs.filter(createTransactionMatcher(query, context)).sort(compareTransactionsDesc);
}

/** 帳戶、分類依 sortOrder 遞增，相同時用 id 讓順序穩定 */
export function compareBySortOrder<T extends { id: string; sortOrder: number }>(
  a: T,
  b: T,
): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
