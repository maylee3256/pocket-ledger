/**
 * 分類圓餅（R02）的規則：某月支出或收入依分類加總。
 *
 * - 只看選定的 kind（支出或收入）；轉帳不計入。
 * - 金額一律換算主幣別（T13，跟 R01 同一個 baseAmountOf）：缺匯率的外幣交易不計入並回報筆數，
 *   所以各分類加總 = R01 的收入或支出總額。
 * - 子分類併入主分類；主分類的 children 列出各子分類，主分類本身（沒選子分類）記的那部分
 *   列成「未細分」，children 加總剛好等於主分類金額。
 * - 沒有分類或分類已被刪除（找不到）的交易歸到「未分類」，不會從總額消失。
 * - 封存的分類照樣計入：封存只影響記帳選單，不影響歷史報表。
 * - T12 退款算「負的支出」，記在退款上存的（＝原支出的）分類、日期用退款當天；所以某分類在退款
 *   那個月可能是負數（原支出在上個月）。圓餅只畫正的扇區，列表照列淨額，合計仍等於 R01 的支出。
 * - 分類找不到主分類（舊備份、parentId 指到子分類）時當作主分類，跟 buildCategoryTree 一致。
 */
import type {
  Account,
  Category,
  CategoryKind,
  CurrencyCode,
  ID,
  Transaction,
} from "../interface/ledger";
import { incomeExpenseEffect, isRefund } from "./currency";

export const UNCATEGORIZED_KEY = "uncategorized";
export const UNCATEGORIZED_NAME = "未分類";
/** 主分類本身（沒選子分類）的那部分 */
export const DIRECT_NAME = "未細分";
export const OTHER_KEY = "other";
export const OTHER_NAME = "其他";

export interface CategoryShare {
  /** 畫面用的穩定 key：分類 id、UNCATEGORIZED_KEY、`<主分類 id>:direct` 或 OTHER_KEY */
  key: string;
  /** 對應的分類；未分類、其他沒有 */
  categoryId?: ID;
  name: string;
  icon?: string;
  /** 主幣別整數最小單位 */
  amount: number;
  /** 計入的交易筆數 */
  count: number;
  /** 只有主分類層有：各子分類＋「未細分」，金額由大到小；沒有任何子分類交易時為空 */
  children: CategoryShare[];
}

export interface CategoryBreakdown {
  kind: CategoryKind;
  /** 各主分類加總，等於 R01 的收入或支出 */
  total: number;
  /** 計入的交易筆數 */
  count: number;
  /** 主分類，金額由大到小 */
  slices: CategoryShare[];
  /** 該 kind 的外幣交易缺匯率而沒計入的筆數（T13） */
  missingRateCount: number;
}

interface Bucket {
  share: CategoryShare;
  sortOrder: number;
  children: Map<string, { share: CategoryShare; sortOrder: number }>;
}

/** 金額由大到小；同額依分類排序，再依名稱，結果才穩定 */
function compareShares(
  a: { share: CategoryShare; sortOrder: number },
  b: { share: CategoryShare; sortOrder: number },
): number {
  if (a.share.amount !== b.share.amount) return b.share.amount - a.share.amount;
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.share.key < b.share.key ? -1 : a.share.key > b.share.key ? 1 : 0;
}

function emptyShare(key: string, name: string, category?: Category): CategoryShare {
  return {
    key,
    categoryId: category?.id,
    name,
    icon: category?.icon,
    amount: 0,
    count: 0,
    children: [],
  };
}

/**
 * 一筆交易落在圓餅的哪裡：主分類 key（分類 id 或 UNCATEGORIZED_KEY），
 * 以及子分類層的 key（子分類 id 或 `<主分類 id>:direct`；未分類沒有）。
 * 只有掛在「真的主分類」底下才算子分類。
 */
function placeInBreakdown(
  tx: Pick<Transaction, "categoryId">,
  categoryById: ReadonlyMap<ID, Category>,
) {
  const category = tx.categoryId ? categoryById.get(tx.categoryId) : undefined;
  const parent = category?.parentId ? categoryById.get(category.parentId) : undefined;
  /** 子分類本身；主分類本身或未分類時沒有 */
  const child = category && parent && !parent.parentId ? category : undefined;
  const root = child ? parent : category;
  const rootKey = root?.id ?? UNCATEGORIZED_KEY;
  const childKey = root ? (child?.id ?? `${root.id}:direct`) : undefined;
  return { root, child, rootKey, childKey };
}

/**
 * 圓餅某一塊（主分類、子分類、「未細分」或未分類）的交易明細，順序照傳入的。
 * 跟 buildCategoryBreakdown 同一套歸類；含缺匯率沒計入金額的外幣交易（列出來才能點進去補匯率）。
 * 「其他」是畫面合併出來的，沒有對應的交易。
 */
export function transactionsOfShare(
  transactions: readonly Transaction[],
  categories: readonly Category[],
  kind: CategoryKind,
  shareKey: string,
): Transaction[] {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  return transactions.filter((tx) => {
    if (tx.type === "transfer") return false;
    // T12 退款算支出
    if ((isRefund(tx) ? "expense" : tx.type) !== kind) return false;
    const { rootKey, childKey } = placeInBreakdown(tx, categoryById);
    return rootKey === shareKey || childKey === shareKey;
  });
}

/**
 * transactions 應是該月的交易（跟 R01 同一份 listTransactions(monthRange(month)) 結果）。
 */
export function buildCategoryBreakdown(
  transactions: readonly Transaction[],
  categories: readonly Category[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  kind: CategoryKind,
  mainCurrency: CurrencyCode,
): CategoryBreakdown {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const buckets = new Map<string, Bucket>();
  let total = 0;
  let count = 0;
  let missingRateCount = 0;

  for (const tx of transactions) {
    const effect = incomeExpenseEffect(tx, accountById.get(tx.accountId), mainCurrency);
    if (effect === undefined) continue;
    if (effect === null) {
      // 缺匯率的筆數算在它原本的類型（退款算支出）
      if ((isRefund(tx) ? "expense" : tx.type) === kind) missingRateCount++;
      continue;
    }
    if (effect.kind !== kind) continue;
    const base = effect.amount;

    const { root, child: sub, rootKey, childKey } = placeInBreakdown(tx, categoryById);
    let bucket = buckets.get(rootKey);
    if (!bucket) {
      bucket = {
        share: emptyShare(rootKey, root?.name ?? UNCATEGORIZED_NAME, root),
        // 未分類同額時排最後
        sortOrder: root?.sortOrder ?? Number.MAX_SAFE_INTEGER,
        children: new Map(),
      };
      buckets.set(rootKey, bucket);
    }
    bucket.share.amount += base;
    bucket.share.count++;

    if (root && childKey) {
      let child = bucket.children.get(childKey);
      if (!child) {
        child = sub
          ? { share: emptyShare(childKey, sub.name, sub), sortOrder: sub.sortOrder }
          : // 「未細分」同額時排在子分類後面
            { share: emptyShare(childKey, DIRECT_NAME), sortOrder: Number.MAX_SAFE_INTEGER };
        if (!sub) child.share.icon = root.icon;
        bucket.children.set(childKey, child);
      }
      child.share.amount += base;
      child.share.count++;
    }

    total += base;
    count++;
  }

  const slices = [...buckets.values()].sort(compareShares).map(({ share, children }) => {
    const list = [...children.values()];
    // 只有「未細分」一項代表這個主分類沒有子分類交易，不必展開
    const hasSubcategory = list.some((c) => !c.share.key.endsWith(":direct"));
    return {
      ...share,
      children: hasSubcategory ? list.sort(compareShares).map((c) => c.share) : [],
    };
  });

  return { kind, total, count, slices, missingRateCount };
}

/**
 * 「拆子分類」檢視：把有子分類的主分類換成它的各子分類＋「未細分」，攤平成同一層，金額由大到小。
 * 子分類名稱前面加上主分類（「餐飲・早餐」、「餐飲・未細分」），免得不同主分類底下同名的子分類分不出來；
 * 沒有子分類交易的主分類、未分類照原樣。加總不變（每個主分類的 children 加總本來就等於主分類）。
 * 同額時保留原本的順序（主分類順序、再子分類順序）。
 */
export function splitSubcategories(slices: readonly CategoryShare[]): CategoryShare[] {
  return slices
    .flatMap((slice) =>
      slice.children.length === 0
        ? [{ ...slice, children: [] }]
        : slice.children.map((child) => ({
            ...child,
            name: `${slice.name}・${child.name}`,
            children: [],
          })),
    )
    .sort((a, b) => b.amount - a.amount);
}

/**
 * 占比（百分比，四捨五入到小數一位）；total 為 0 時回 0。
 * 只給畫面顯示，加總用金額本身，不用占比。
 */
export function sharePercent(amount: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((amount * 1000) / total) / 10;
}

/**
 * 圓餅最多畫 maxSlices 塊：超過時保留前 maxSlices − 1 大，其餘併成「其他」（灰色）。
 * 分類色只有固定的幾個，不循環重用，避免兩個分類同色（見 components/Chart）。
 * 輸入須已由大到小排序（buildCategoryBreakdown 的結果就是）。
 */
export function foldSmallShares(
  shares: readonly CategoryShare[],
  maxSlices: number,
): CategoryShare[] {
  if (shares.length <= maxSlices) return [...shares];
  const kept = shares.slice(0, maxSlices - 1);
  const rest = shares.slice(maxSlices - 1);
  const other: CategoryShare = {
    key: OTHER_KEY,
    name: OTHER_NAME,
    amount: rest.reduce((sum, s) => sum + s.amount, 0),
    count: rest.reduce((sum, s) => sum + s.count, 0),
    children: [],
  };
  return [...kept, other];
}
