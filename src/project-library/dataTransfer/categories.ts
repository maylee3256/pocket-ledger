import type { Budget, Category, CategoryKind, ID, RecurringRule } from "../interface/ledger";
import { isHexColor } from "./categoryColors";
import { LedgerIntegrityError } from "./ledgerIntegrity";
import { compareBySortOrder } from "./transactionQuery";

/**
 * 兩層分類的規則（C01）。分類管理頁、記帳表單（T01）、報表共用。
 *
 * 封存規則：主分類封存時，底下子分類一律「視為封存」（不出現在記帳選單），
 * 但不改子分類本身的 archived 欄位；主分類取消封存後，子分類回到各自原本的狀態。
 * 這樣封存／取消封存主分類是一次寫入，不會把使用者單獨封存過的子分類意外放出來。
 *
 * 容器規則：有子分類的主分類只當群組，不能記帳（isContainerCategory）。主分類第一次有子分類時，
 * 資料來源會把它原有的交易與週期規則搬到「〇〇（其他）」子分類（planOtherChild）。
 */

export interface CategoryNode {
  category: Category;
  children: Category[];
}

/** 分類寫入前的檢查錯誤，訊息直接給使用者看 */
export class CategoryRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "CategoryRuleError";
  }
}

export type CategoryDeleteBlocker =
  | "has-transactions"
  | "has-children"
  /** X01：週期規則的範本用這個分類 */
  | "has-recurring"
  /** X05：預算方案有填這個分類的金額 */
  | "has-budgets";

const DELETE_BLOCKER_MESSAGE: Record<CategoryDeleteBlocker, (id: ID, count: number) => string> = {
  "has-transactions": (id, n) => `分類 ${id} 有 ${n} 筆交易，只能封存不能刪除`,
  "has-children": (id, n) => `分類 ${id} 底下還有 ${n} 個子分類，請先刪除或移走子分類`,
  // 規則與預算不能默默改掉（刪掉後會指向不存在的分類），請使用者自己決定：改、刪，或用合併一次改到別的分類
  "has-recurring": (_, n) =>
    `有 ${n} 個週期規則使用這個分類，請先修改或刪除規則，或用「合併」改到其他分類`,
  "has-budgets": (_, n) =>
    `有 ${n} 個預算方案有填這個分類的金額，請先修改或刪除方案，或用「合併」改到其他分類`,
};

/**
 * 刪除被擋下：有交易只能封存；有子分類要先刪除或移走子分類；
 * 被週期規則或預算引用時要先改掉引用（否則留下指向不存在分類的懸空參照）。
 */
export class CategoryInUseError extends LedgerIntegrityError {
  constructor(
    readonly categoryId: ID,
    readonly reason: CategoryDeleteBlocker,
    readonly count: number,
  ) {
    super(DELETE_BLOCKER_MESSAGE[reason](categoryId, count));
    this.name = "CategoryInUseError";
  }
}

export const CATEGORY_NAME_MAX_LENGTH = 20;

const byId = (categories: readonly Category[]) => new Map(categories.map((c) => [c.id, c]));

/** 分類本身封存，或所屬主分類封存，都算封存 */
export function isCategoryArchived(category: Category, categories: readonly Category[]): boolean {
  if (category.archived) return true;
  if (!category.parentId) return false;
  return byId(categories).get(category.parentId)?.archived ?? false;
}

/**
 * 依 kind 組成兩層樹，同層依 sortOrder 排序。
 * parentId 指到不存在、不同 kind 或本身是子分類的資料（例如舊備份）時，當成主分類顯示，不會消失。
 */
export function buildCategoryTree(
  categories: readonly Category[],
  kind: CategoryKind,
): CategoryNode[] {
  const ofKind = categories.filter((c) => c.kind === kind).sort(compareBySortOrder);
  const map = byId(ofKind);
  const isRoot = (c: Category) => {
    const parent = c.parentId ? map.get(c.parentId) : undefined;
    return !parent || parent.parentId !== undefined;
  };
  return ofKind.filter(isRoot).map((category) => ({
    category,
    children: ofKind.filter((c) => c.parentId === category.id && !isRoot(c)),
  }));
}

/**
 * 記帳選單可選的分類：排除封存的主分類（連同其子分類）與封存的子分類。
 * 給 T01 記帳表單使用。
 */
export function selectableCategories(
  categories: readonly Category[],
  kind: CategoryKind,
): CategoryNode[] {
  return buildCategoryTree(categories, kind)
    .filter((node) => !node.category.archived)
    .map((node) => ({ ...node, children: node.children.filter((c) => !c.archived) }));
}

/**
 * 容器分類：底下有子分類（含已封存的子分類）的主分類。
 * 容器分類本身不能記帳，交易、週期規則都要記在子分類上；預算、篩選選主分類則代表含全部子分類。
 */
export function isContainerCategory(
  id: ID,
  categories: readonly Pick<Category, "id" | "parentId">[],
): boolean {
  const self = categories.find((c) => c.id === id);
  if (!self || self.parentId) return false;
  return categories.some((c) => c.parentId === id);
}

export const CONTAINER_CATEGORY_MESSAGE = "這個分類底下有子分類，請選擇子分類";

/** 主分類原本的紀錄搬去的子分類名稱：「餐飲（其他）」，太長時只叫「其他」 */
export function otherChildName(parentName: string): string {
  const name = `${parentName.trim()}（其他）`;
  return name.length <= CATEGORY_NAME_MAX_LENGTH ? name : "其他";
}

/**
 * 主分類有了子分類之後，它自己原有的紀錄要搬到「〇〇（其他）」子分類。
 * 已有同名、未封存的子分類就沿用；否則建一個新的（id 由主分類 id 推出，避免資料來源要自己產生亂數 id）。
 */
export function planOtherChild(
  parent: Category,
  categories: readonly Category[],
): { child: Category; created: boolean } {
  const name = otherChildName(parent.name);
  const existing = categories.find(
    (c) => c.parentId === parent.id && !c.archived && c.name.trim() === name,
  );
  if (existing) return { child: existing, created: false };

  let id = `${parent.id}-other`;
  for (let n = 2; categories.some((c) => c.id === id); n++) id = `${parent.id}-other-${n}`;
  const child: Category = {
    id,
    name,
    kind: parent.kind,
    archived: false,
    parentId: parent.id,
    sortOrder: nextSortOrder(categories, parent.kind, parent.id),
  };
  if (parent.icon) child.icon = parent.icon;
  return { child, created: true };
}

/** 新分類排在同層最後 */
export function nextSortOrder(
  categories: readonly Category[],
  kind: CategoryKind,
  parentId?: ID,
): number {
  const siblings = categories.filter((c) => c.kind === kind && c.parentId === parentId);
  return siblings.length === 0 ? 0 : Math.max(...siblings.map((c) => c.sortOrder)) + 1;
}

/**
 * 檢查要存入的分類：名稱必填、子分類只能掛在同 kind 的主分類下、最多兩層。
 * categories 是目前資料庫內的全部分類（可含 draft 自己的舊版本）。
 */
export function validateCategory(draft: Category, categories: readonly Category[]): void {
  const name = draft.name.trim();
  if (!name) throw new CategoryRuleError("請輸入分類名稱");
  if (name.length > CATEGORY_NAME_MAX_LENGTH) {
    throw new CategoryRuleError(`分類名稱最多 ${CATEGORY_NAME_MAX_LENGTH} 個字`);
  }

  if (draft.color !== undefined && !isHexColor(draft.color)) {
    throw new CategoryRuleError("顏色格式不正確");
  }

  const others = categories.filter((c) => c.id !== draft.id);
  const existing = categories.find((c) => c.id === draft.id);
  if (existing && existing.kind !== draft.kind) {
    throw new CategoryRuleError("分類建立後不能改變支出／收入");
  }

  const hasChildren = others.some((c) => c.parentId === draft.id);
  if (!draft.parentId) return;

  if (draft.parentId === draft.id) throw new CategoryRuleError("分類不能掛在自己底下");
  const parent = others.find((c) => c.id === draft.parentId);
  if (!parent) throw new CategoryRuleError("找不到所選的主分類");
  if (parent.kind !== draft.kind) throw new CategoryRuleError("子分類必須與主分類同為支出或收入");
  if (parent.parentId) throw new CategoryRuleError("分類最多兩層，不能掛在子分類底下");
  if (hasChildren) throw new CategoryRuleError("這個分類底下有子分類，不能改成子分類");
}

/**
 * 同層內上移（-1）或下移（+1）。回傳 sortOrder 有變動的分類（需要寫回資料庫的那些），
 * 已在頂端／底端時回傳空陣列。同層會重新編號為 0..n-1，避免舊資料 sortOrder 重複時換不動。
 */
export function moveCategory(
  categories: readonly Category[],
  id: ID,
  direction: -1 | 1,
): Category[] {
  const target = categories.find((c) => c.id === id);
  if (!target) return [];
  const siblings = categories
    .filter((c) => c.kind === target.kind && c.parentId === target.parentId)
    .sort(compareBySortOrder);
  const from = siblings.findIndex((c) => c.id === id);
  const to = from + direction;
  if (to < 0 || to >= siblings.length) return [];

  const reordered = [...siblings];
  [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
  return reordered
    .map((c, index) => ({ before: c, after: { ...c, sortOrder: index } }))
    .filter(({ before, after }) => before.sortOrder !== after.sortOrder)
    .map(({ after }) => after);
}

/** 刪除前的判斷；資料來源的 deleteCategory 與畫面共用同一套規則 */
export function assertCanDeleteCategory(categoryId: ID, usage: CategoryUsage): void {
  if (usage.transactionCount > 0) {
    throw new CategoryInUseError(categoryId, "has-transactions", usage.transactionCount);
  }
  if (usage.childCount > 0) {
    throw new CategoryInUseError(categoryId, "has-children", usage.childCount);
  }
  if ((usage.recurringCount ?? 0) > 0) {
    throw new CategoryInUseError(categoryId, "has-recurring", usage.recurringCount!);
  }
  if ((usage.budgetCount ?? 0) > 0) {
    throw new CategoryInUseError(categoryId, "has-budgets", usage.budgetCount!);
  }
}

export interface CategoryUsage {
  transactionCount: number;
  childCount: number;
  recurringCount?: number;
  budgetCount?: number;
}

/** 引用這個分類的週期規則與預算數（刪除前檢查用；兩種資料來源共用） */
export function countCategoryReferences(
  categoryId: ID,
  data: { recurring: readonly RecurringRule[]; budgets: readonly Budget[] },
): Pick<CategoryUsage, "recurringCount" | "budgetCount"> {
  return {
    recurringCount: data.recurring.filter((r) => r.template.categoryId === categoryId).length,
    budgetCount: data.budgets.filter((b) =>
      b.categoryLimits.some((l) => l.categoryId === categoryId),
    ).length,
  };
}
