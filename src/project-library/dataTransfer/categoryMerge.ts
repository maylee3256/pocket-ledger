import type { Budget, Category, ID, RecurringRule } from "../interface/ledger";
import {
  CategoryRuleError,
  isCategoryArchived,
  isContainerCategory,
  nextSortOrder,
} from "./categories";
import { compareBySortOrder } from "./transactionQuery";

/**
 * 分類合併（C02）：把分類 A（from）的交易全部改掛到 B（to），再封存 A。
 *
 * 規則：
 * - A、B 必須同為支出或收入，且不是同一個分類。
 * - B 不能是已封存的分類（含主分類封存而一併視為封存的子分類）：合併後的交易應該還能在記帳選單選到。
 * - B 可以是子分類，交易就直接掛在該子分類。
 * - 沒有子分類的 A 不能合到有子分類的主分類（容器分類不能記帳），要選 B 的某個子分類。
 * - A 是有子分類的主分類時，子分類跟著搬到 B 底下成為 B 的子分類（保留各自的封存狀態，
 *   排到 B 現有子分類之後）。這時 B 必須是主分類，因為分類最多兩層；B 也不能是 A 自己的子分類
 *   （這條已被「B 必須是主分類」涵蓋）。
 * - A 本身已封存仍可合併（常見情境：先封存、之後才想整理舊交易）。
 *
 * 週期規則（recurring.template.categoryId）與預算方案（budgets.categoryLimits）引用 A 的，也改成 B（方案同時有 A、B 時金額相加），
 * 避免 A 封存後這兩處指向一個選不到的分類。
 */

export interface CategoryMergePlan {
  from: Category;
  to: Category;
  /** 要寫回的分類：封存後的 A，以及搬到 B 底下的子分類 */
  categories: Category[];
  /** 搬到 B 底下的子分類 id（UI 提示用） */
  movedChildIds: ID[];
}

/**
 * 檢查並算出合併後要寫回的分類。不合法時丟 CategoryRuleError（訊息直接給使用者看）。
 * categories 是目前資料庫內的全部分類。
 */
export function planCategoryMerge(
  fromId: ID,
  toId: ID,
  categories: readonly Category[],
): CategoryMergePlan {
  const from = categories.find((c) => c.id === fromId);
  const to = categories.find((c) => c.id === toId);
  if (!from) throw new CategoryRuleError("找不到要合併的分類");
  if (!to) throw new CategoryRuleError("找不到合併的目標分類");
  if (from.id === to.id) throw new CategoryRuleError("不能合併到自己");
  if (from.kind !== to.kind) throw new CategoryRuleError("只能合併到同為支出或收入的分類");
  if (isCategoryArchived(to, categories)) throw new CategoryRuleError("不能合併到已封存的分類");

  const children = categories.filter((c) => c.parentId === from.id).sort(compareBySortOrder);
  if (children.length > 0 && to.parentId) {
    throw new CategoryRuleError("這個分類底下有子分類，只能合併到主分類（分類最多兩層）");
  }
  // 容器分類不能記帳：沒有子分類的 A 只能合到 B 的某個子分類。
  // A 本身有子分類時可以合到任何主分類（子分類搬過去，A 自己若有舊紀錄由資料來源搬到「B（其他）」）
  if (children.length === 0 && isContainerCategory(to.id, categories)) {
    throw new CategoryRuleError(`「${to.name}」底下有子分類，請合併到其中一個子分類`);
  }

  const start = nextSortOrder(categories, to.kind, to.id);
  const moved = children.map((c, i) => ({ ...c, parentId: to.id, sortOrder: start + i }));
  return {
    from,
    to,
    categories: [{ ...from, archived: true }, ...moved],
    movedChildIds: moved.map((c) => c.id),
  };
}

/** 合併的合法目標，依分類樹順序（主分類後接它的子分類）；給 UI 的選單用 */
export function categoryMergeTargets(fromId: ID, categories: readonly Category[]): Category[] {
  const from = categories.find((c) => c.id === fromId);
  if (!from) return [];
  const ofKind = categories.filter((c) => c.kind === from.kind).sort(compareBySortOrder);
  const roots = ofKind.filter((c) => !c.parentId);
  const ordered = roots.flatMap((r) => [r, ...ofKind.filter((c) => c.parentId === r.id)]);
  return ordered.filter((c) => {
    try {
      planCategoryMerge(fromId, c.id, categories);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * 預算方案裡 from 的金額改記到 to；方案同時有兩者時金額相加（合併後的支出都算在 to）。
 * 沒變動回傳 null（不必寫回）
 */
export function remapBudgetCategory(budget: Budget, fromId: ID, toId: ID): Budget | null {
  const from = budget.categoryLimits.find((l) => l.categoryId === fromId);
  if (!from) return null;
  const to = budget.categoryLimits.find((l) => l.categoryId === toId);
  const categoryLimits = budget.categoryLimits
    .filter((l) => l.categoryId !== fromId)
    .map((l) => (l === to ? { ...l, limit: l.limit + from.limit } : l));
  // B 原本沒有金額時沿用 A 的設定（含結轉）；兩者都有時保留 B 的結轉設定
  if (!to) categoryLimits.push({ ...from, categoryId: toId });
  return { ...budget, categoryLimits };
}

/** 週期規則範本引用 from 的改成 to。沒變動回傳 null */
export function remapRecurringCategory(
  rule: RecurringRule,
  fromId: ID,
  toId: ID,
): RecurringRule | null {
  if (rule.template.categoryId !== fromId) return null;
  return { ...rule, template: { ...rule.template, categoryId: toId } };
}
