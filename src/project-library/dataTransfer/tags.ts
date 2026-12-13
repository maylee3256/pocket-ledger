/**
 * T06 標籤的規則（純函式，兩種資料來源與畫面共用）。
 *
 * - 名稱前後空白、開頭的「#」忽略（其他 App 匯出的標籤常寫成 #旅行），中間連續空白併成一個。
 * - 名稱不分大小寫不可重複：同名標籤會讓篩選與排行分成兩列，看起來像 bug。
 * - 交易上的 tagIds 不重複、沒有標籤就不存這欄（不存空陣列），查詢與匯出比對才一致。
 * - 刪除標籤：從所有交易、週期規則範本、記帳範本拿掉它，不刪交易。
 */
import type { ID, Tag, Transaction, TransactionTemplate, RecurringRule } from "../interface/ledger";
import { compareBySortOrder } from "./transactionQuery";

export const TAG_NAME_MAX_LENGTH = 20;

export class TagRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TagRuleError";
  }
}

export function normalizeTagName(name: string): string {
  return name
    .trim()
    .replace(/^[#＃]+/, "")
    .trim()
    .replace(/\s+/g, " ");
}

const nameKey = (name: string) => normalizeTagName(name).toLowerCase();

/** 新增或改名前的檢查；不合法回錯誤訊息，合法回 null。selfId 是改名中的標籤（跟自己同名不算重複） */
export function validateTagName(name: string, tags: readonly Tag[], selfId?: ID): string | null {
  const normalized = normalizeTagName(name);
  if (!normalized) return "請輸入標籤名稱";
  if (normalized.length > TAG_NAME_MAX_LENGTH) return `標籤名稱最多 ${TAG_NAME_MAX_LENGTH} 個字`;
  // CSV 匯出與 D04 匯入都用分號分隔多個標籤
  if (/[;；]/.test(normalized)) return "標籤名稱不能有分號";
  const key = normalized.toLowerCase();
  if (tags.some((t) => t.id !== selfId && nameKey(t.name) === key)) {
    return `已經有「${normalized}」這個標籤`;
  }
  return null;
}

/** 依名稱找標籤（不分大小寫、忽略開頭 #） */
export function findTagByName(tags: readonly Tag[], name: string): Tag | undefined {
  const key = nameKey(name);
  return key ? tags.find((t) => nameKey(t.name) === key) : undefined;
}

export function sortTags(tags: readonly Tag[]): Tag[] {
  return [...tags].sort(compareBySortOrder);
}

/** 新標籤排在最後 */
export function nextTagSortOrder(tags: readonly Pick<Tag, "sortOrder">[]): number {
  return tags.reduce((max, t) => Math.max(max, t.sortOrder + 1), 0);
}

/** 去掉重複與空字串，保留第一次出現的順序；結果是空的回 undefined（不存空陣列） */
export function normalizeTagIds(ids: readonly ID[] | undefined): ID[] | undefined {
  if (!ids) return undefined;
  const unique = [...new Set(ids.filter(Boolean))];
  return unique.length > 0 ? unique : undefined;
}

/** 把 tagIds 寫進物件（複本）：空的就刪掉欄位 */
export function withTagIds<T extends { tagIds?: ID[] }>(
  item: T,
  ids: readonly ID[] | undefined,
): T {
  const next = { ...item };
  const normalized = normalizeTagIds(ids);
  if (normalized) next.tagIds = normalized;
  else delete next.tagIds;
  return next;
}

/** 拿掉某個標籤；沒有貼這個標籤回 null（呼叫端就不必寫回） */
export function removeTagId<T extends { tagIds?: ID[] }>(item: T, tagId: ID): T | null {
  if (!item.tagIds?.includes(tagId)) return null;
  return withTagIds(
    item,
    item.tagIds.filter((id) => id !== tagId),
  );
}

export function removeTagFromRecurring(rule: RecurringRule, tagId: ID): RecurringRule | null {
  const template = removeTagId(rule.template, tagId);
  return template ? { ...rule, template } : null;
}

export function removeTagFromTemplate(
  template: TransactionTemplate,
  tagId: ID,
): TransactionTemplate | null {
  const prefill = removeTagId(template.prefill, tagId);
  return prefill ? { ...template, prefill } : null;
}

/** 貼了這個標籤的交易筆數（設定頁刪除前提示用） */
export function countTagTransactions(tagId: ID, transactions: readonly Transaction[]): number {
  return transactions.filter((t) => t.tagIds?.includes(tagId)).length;
}

/** 依 tagIds 順序取標籤；已刪除的 id 略過 */
export function tagsOf(ids: readonly ID[] | undefined, tagsById: ReadonlyMap<ID, Tag>): Tag[] {
  return (ids ?? []).map((id) => tagsById.get(id)).filter((t): t is Tag => !!t);
}

/**
 * 依名稱找標籤，沒有就建立（D04 匯入）。回傳 id（順序同 names、去重）與新建的標籤；
 * existing 不會被改動。
 */
export function resolveTagNames(
  names: readonly string[],
  existing: readonly Tag[],
  newId: () => ID,
): { ids: ID[]; created: Tag[] } {
  const all = [...existing];
  const created: Tag[] = [];
  const ids: ID[] = [];
  for (const raw of names) {
    const name = normalizeTagName(raw).slice(0, TAG_NAME_MAX_LENGTH);
    if (!name) continue;
    let tag = findTagByName(all, name);
    if (!tag) {
      tag = { id: newId(), name, sortOrder: nextTagSortOrder(all) };
      all.push(tag);
      created.push(tag);
    }
    if (!ids.includes(tag.id)) ids.push(tag.id);
  }
  return { ids, created };
}
