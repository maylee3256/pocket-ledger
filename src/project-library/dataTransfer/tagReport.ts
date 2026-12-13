/**
 * 標籤排行（R06）的規則：某段期間的支出或收入依標籤加總，由大到小。T07 商家不做，所以只有標籤。
 *
 * - 只看選定的 kind（支出或收入）；轉帳不計入（同 R01、R02）。
 * - 金額換算主幣別（T13，跟 R01／R02 同一個 baseAmountOf）：缺匯率的外幣交易不計入並回報筆數。
 * - 一筆交易貼了多個標籤時，在每個標籤各算一次：這樣每個標籤的金額都等於「搜尋頁用這個標籤
 *   篩選」的支出合計（tagReport.test.ts 驗證），但各標籤加總會大於實際花費，畫面要註明。
 * - 實際花費（每筆只算一次）= taggedTotal + untagged.amount = total，total 跟 R01 的收入或支出相同。
 * - 標籤已刪除（找不到）的 id 略過；全部都找不到就算「未貼標籤」。
 * - T12 退款是負的支出（currency.ts 的 incomeExpenseEffect，跟 R01／R02 同一套）：退款上存著原支出的
 *   tagIds（refunds.ts 記退款時複製、原支出改標籤時同步），從那些標籤的支出扣掉，不算收入；
 *   日期用退款當天，所以某標籤在退款那段期間可能是負數。
 */
import type {
  Account,
  CategoryKind,
  CurrencyCode,
  ID,
  Tag,
  Transaction,
} from "../interface/ledger";
import { incomeExpenseEffect, isRefund } from "./currency";
import { compareBySortOrder } from "./transactionQuery";

export interface TagRankingRow {
  tagId: ID;
  name: string;
  /** 主幣別整數最小單位 */
  amount: number;
  /** 貼了這個標籤的交易筆數 */
  count: number;
}

export interface TagRanking {
  kind: CategoryKind;
  /** 有交易的標籤，金額由大到小（同額依標籤順序） */
  rows: TagRankingRow[];
  /** 該 kind 全部交易的合計（每筆一次），等於 R01 的收入或支出 */
  total: number;
  /** 有貼（現存）標籤的交易合計，每筆只算一次 */
  taggedTotal: number;
  /** 沒貼標籤的交易 */
  untagged: { amount: number; count: number };
  /** 貼了兩個以上標籤的筆數；> 0 時各標籤加總會大於 taggedTotal */
  multiTagCount: number;
  /** 外幣交易缺匯率而沒計入的筆數（T13） */
  missingRateCount: number;
}

/** transactions 應是該期間的交易（跟 R01 同一份 listTransactions 結果） */
export function buildTagRanking(
  transactions: readonly Transaction[],
  tags: readonly Tag[],
  accounts: readonly Pick<Account, "id" | "currency">[],
  kind: CategoryKind,
  mainCurrency: CurrencyCode,
): TagRanking {
  const tagById = new Map(tags.map((t) => [t.id, t]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const rows = new Map<ID, TagRankingRow>();
  let total = 0;
  let taggedTotal = 0;
  let multiTagCount = 0;
  let missingRateCount = 0;
  const untagged = { amount: 0, count: 0 };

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
    total += base;
    // 去重：舊資料或手動編過的備份若有重複 id，同一個標籤也只算一次
    const tagIds = [...new Set(tx.tagIds ?? [])].filter((id) => tagById.has(id));
    if (tagIds.length === 0) {
      untagged.amount += base;
      untagged.count++;
      continue;
    }
    taggedTotal += base;
    if (tagIds.length > 1) multiTagCount++;
    for (const id of tagIds) {
      let row = rows.get(id);
      if (!row) {
        row = { tagId: id, name: tagById.get(id)!.name, amount: 0, count: 0 };
        rows.set(id, row);
      }
      row.amount += base;
      row.count++;
    }
  }

  const sorted = [...rows.values()].sort((a, b) => {
    if (a.amount !== b.amount) return b.amount - a.amount;
    return compareBySortOrder(tagById.get(a.tagId)!, tagById.get(b.tagId)!);
  });
  return { kind, rows: sorted, total, taggedTotal, untagged, multiTagCount, missingRateCount };
}
