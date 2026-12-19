/**
 * X05 預算方案的規則：已用金額、提示等級與結轉。預算頁與首頁超支提示共用，數字驗證在 budgets.test.ts。
 *
 * 一個方案（Budget）展開成多「行」（BudgetLine）：每個有填金額的分類各一行，再加一行「總額」。
 * 每一行各自算已用、剩餘與提示等級。
 * - 分類行：主分類含它底下的子分類；主分類與子分類都填了金額時各自檢查（子分類的支出同時算進主分類那一行）。
 *   沒填金額的分類不納入管理，也不算進總額。
 * - 總額不能自己填，是分類的加總（budgetTotalStatus）：只加「頂層」的分類行（主分類；或主分類沒填金額的子分類），
 *   主分類有填時它的子分類已包含在內，不重複加。上限、結轉、可用額度、已用都是這些行的加總，
 *   所以總額的已用只算有填金額的分類。頂層分類行少於兩行時總額等於那一行，不另外列出。
 * - 只計支出（type === "expense"）：收入（含「退款」分類）與轉帳都不計入；轉帳手續費是一般支出，照算。
 *   T12 退款（refundOfId）當負的支出，從退款當天所屬月份、原支出的分類扣掉（已用可能因此變少）。
 * - 金額換算成主幣別：主幣別帳戶用 amount，外幣用交易上存的 baseAmount（currency.ts 的 baseAmountOf）；
 *   缺匯率的舊外幣交易不計入，回報筆數讓畫面標示。
 * - 每月重新計算：已用金額不存在任何地方，每次都依「選的月份」從交易即時算出，換月自然歸零。
 * - 提示：已用 ≥ 上限 × alertPercent%（預設 80%）是「接近上限」；超過上限是「已超支」；剛好用完算接近上限。
 *   門檻每個方案一個，但總額（Budget.totalAlertOff）與每個分類（BudgetCategoryLimit.alertOff）可各自關閉門檻提醒：
 *   關閉的那一行不會變成「接近上限」，超過上限仍是「已超支」。
 *
 * ## X06 結轉
 * 結轉只用在分類，每個分類各自開關（BudgetCategoryLimit.rolloverSince）；總額沒有自己的結轉，
 * 它的結轉就是頂層分類行結轉的加總。
 * 開啟結轉的那一行，本月可用額度 = 上限 + 結轉；
 * 結轉 = 從 rolloverSince 到上個月，每個月「上限 − 已用」的加總（剩餘帶入為正、超支扣減為負）。
 * 每次都從交易重算，不存任何累計值：改了前幾個月的交易，之後每個月的結轉自動跟著變。
 * - 用目前的上限回推每一個月（沒有存歷史上限）：改上限會連過去月份的剩餘一起重算。
 * - rolloverSince 當月本身沒有結轉；看 rolloverSince 之前的月份也沒有結轉。
 * - 超支多到額度變成 0 或負數時，該月任何支出都算超支；已用百分比顯示 100%。
 * - 前幾個月缺匯率的外幣支出照樣不計入，缺匯率筆數只回報本月的。
 */
import type {
  Account,
  Budget,
  Category,
  CurrencyCode,
  ID,
  ISODate,
  Transaction,
} from "../interface/ledger";
import { incomeExpenseEffect, isRefund } from "./currency";
import { addMonths, isValidMonthKey, monthRange, type MonthKey } from "./dailyGroups";
import { LedgerIntegrityError } from "./ledgerIntegrity";

export const DEFAULT_BUDGET_ALERT_PERCENT = 80;
export const BUDGET_NAME_MAX_LENGTH = 20;
/** 名稱留空時用的名稱 */
export const DEFAULT_BUDGET_NAME = "每月預算";

export class BudgetRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "BudgetRuleError";
  }
}

export function budgetAlertPercent(budget: Pick<Budget, "alertPercent">): number {
  return budget.alertPercent ?? DEFAULT_BUDGET_ALERT_PERCENT;
}

function isPositiveAmount(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0;
}

/** 寫入前檢查，訊息直接給使用者看 */
export function validateBudget(budget: Budget): void {
  const name = budget.name.trim();
  if (!name) throw new BudgetRuleError("請輸入方案名稱");
  if (name.length > BUDGET_NAME_MAX_LENGTH) {
    throw new BudgetRuleError(`方案名稱最多 ${BUDGET_NAME_MAX_LENGTH} 個字`);
  }
  if (!Array.isArray(budget.categoryLimits)) throw new BudgetRuleError("分類金額格式不正確");
  if (budget.categoryLimits.length === 0) {
    throw new BudgetRuleError("請至少填一個分類的金額");
  }
  const seen = new Set<ID>();
  for (const { categoryId, limit } of budget.categoryLimits) {
    if (!categoryId) throw new BudgetRuleError("分類金額缺少分類");
    if (seen.has(categoryId)) throw new BudgetRuleError("同一個分類只能填一次金額");
    seen.add(categoryId);
    if (!isPositiveAmount(limit)) throw new BudgetRuleError("分類金額要是大於 0 的金額");
  }
  if (
    budget.categoryLimits.some(
      (l) => l.rolloverSince !== undefined && !isValidMonthKey(l.rolloverSince),
    )
  ) {
    throw new BudgetRuleError("結轉起始月份不正確");
  }
  if (
    (budget.totalAlertOff !== undefined && budget.totalAlertOff !== true) ||
    budget.categoryLimits.some((l) => l.alertOff !== undefined && l.alertOff !== true)
  ) {
    throw new BudgetRuleError("門檻提醒設定不正確");
  }
  const { alertPercent } = budget;
  if (
    alertPercent !== undefined &&
    (!Number.isSafeInteger(alertPercent) || alertPercent < 1 || alertPercent > 100)
  ) {
    throw new BudgetRuleError("提示門檻要是 1 到 100 的整數");
  }
}

/** 方案裡的一行：總額或一個分類 */
export interface BudgetLine {
  /** "total" 或分類 id */
  key: "total" | ID;
  limit: number;
  /** 這一行要算的分類（分類行含子分類；總額行是所有分類行的聯集） */
  categoryIds: ReadonlySet<ID>;
  /** X06 這一行的結轉起始月；沒有＝不結轉 */
  rolloverSince?: MonthKey;
  /** 關閉門檻提醒：不會是 "warning"，超支仍是 "over" */
  alertOff?: true;
}

export const TOTAL_LINE_KEY = "total";

/**
 * 把方案展開成分類行（不含總額，總額見 budgetTotalStatus），依 categories 的順序
 * （呼叫端傳分類樹順序時，主分類後接它的子分類）。
 * 已刪除的分類（不在 categories 裡）仍會列出，只算得到那個 id 本身。
 */
export function budgetLines(
  budget: Pick<Budget, "categoryLimits">,
  categories: readonly Pick<Category, "id" | "parentId">[],
): BudgetLine[] {
  const lines: BudgetLine[] = [];
  const order = new Map(categories.map((c, i) => [c.id, i]));
  const sorted = [...budget.categoryLimits].sort(
    (a, b) =>
      (order.get(a.categoryId) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(b.categoryId) ?? Number.MAX_SAFE_INTEGER),
  );
  for (const { categoryId, limit, rolloverSince, alertOff } of sorted) {
    const ids = new Set<ID>([categoryId]);
    for (const c of categories) if (c.parentId === categoryId) ids.add(c.id);
    const line = withRollover({ key: categoryId, limit, categoryIds: ids }, rolloverSince);
    lines.push(alertOff ? { ...line, alertOff: true } : line);
  }
  return lines;
}

/** 一行的顯示名稱；子分類附上主分類名稱，畫面寫成「主分類 › 子分類」 */
export interface BudgetLineLabel {
  name: string;
  /** 子分類的主分類名稱 */
  parentName?: string;
  /** 分類行的分類；總額或已刪除的分類為 undefined */
  category?: Category;
  parent?: Category;
}

export function budgetLineLabel(
  key: BudgetLine["key"],
  categoriesById: ReadonlyMap<ID, Category>,
): BudgetLineLabel {
  if (key === TOTAL_LINE_KEY) return { name: "總額" };
  const category = categoriesById.get(key);
  if (!category) return { name: "（已刪除的分類）" };
  const parent = category.parentId ? categoriesById.get(category.parentId) : undefined;
  return parent
    ? { name: category.name, parentName: parent.name, category, parent }
    : { name: category.name, category };
}

/** 純文字的行名稱（首頁提示用）：子分類寫成「主分類 › 子分類」 */
export function budgetLineLabelText(label: BudgetLineLabel): string {
  return label.parentName ? `${label.parentName} › ${label.name}` : label.name;
}

/**
 * 頂層的分類：主分類，或主分類沒在本方案填金額的子分類（已刪除的分類也算頂層）。
 * 頂層分類的範圍互不重疊，加起來就是總額。
 */
export function topLevelBudgetCategoryIds(
  budget: Pick<Budget, "categoryLimits">,
  categories: readonly Pick<Category, "id" | "parentId">[],
): Set<ID> {
  const inBudget = new Set(budget.categoryLimits.map((l) => l.categoryId));
  const parentOf = new Map(categories.map((c) => [c.id, c.parentId]));
  return new Set(
    [...inBudget].filter((id) => {
      const parentId = parentOf.get(id);
      return !parentId || !inBudget.has(parentId);
    }),
  );
}

/** 總額的每月上限：頂層分類上限的加總（表單顯示用） */
export function budgetTotalLimit(
  budget: Pick<Budget, "categoryLimits">,
  categories: readonly Pick<Category, "id" | "parentId">[],
): number {
  const top = topLevelBudgetCategoryIds(budget, categories);
  return budget.categoryLimits.reduce((sum, l) => (top.has(l.categoryId) ? sum + l.limit : sum), 0);
}

/** 有結轉才加上 rolloverSince 欄位，沒有就不出現（比對、序列化較乾淨） */
function withRollover(line: BudgetLine, rolloverSince: MonthKey | undefined): BudgetLine {
  return rolloverSince ? { ...line, rolloverSince } : line;
}

/** 子分類加總超過主分類上限的主分類（表單提醒用；允許儲存） */
export function subcategoryOverflow(
  budget: Pick<Budget, "categoryLimits">,
  categories: readonly Pick<Category, "id" | "parentId">[],
): { categoryId: ID; limit: number; childrenTotal: number }[] {
  const limits = new Map(budget.categoryLimits.map((l) => [l.categoryId, l.limit]));
  const result: { categoryId: ID; limit: number; childrenTotal: number }[] = [];
  for (const [categoryId, limit] of limits) {
    let childrenTotal = 0;
    for (const c of categories) {
      if (c.parentId === categoryId) childrenTotal += limits.get(c.id) ?? 0;
    }
    if (childrenTotal > limit) result.push({ categoryId, limit, childrenTotal });
  }
  return result;
}

export type BudgetLevel = "ok" | "warning" | "over";

export interface BudgetLineStatus {
  line: BudgetLine;
  /** 已用（主幣別整數最小單位） */
  spent: number;
  /** X06 從之前月份帶來的結轉；正數是剩餘帶入、負數是超支扣減，沒開結轉為 0 */
  carryOver: number;
  /** 本月可用額度 = 上限 + 結轉 */
  available: number;
  /** 可用額度 − 已用；超支時為負 */
  remaining: number;
  /** 已用占可用額度的百分比（無條件捨去），可超過 100；額度 ≤ 0 時為 100 */
  percent: number;
  level: BudgetLevel;
  /** 外幣支出缺匯率而沒有計入的筆數 */
  missingRateCount: number;
}

export interface BudgetStatus {
  budget: Budget;
  /** 總額（有兩行以上頂層分類時）在前，分類依分類順序 */
  lines: BudgetLineStatus[];
}

export interface BudgetContext {
  /** 要看哪個月（YYYY-MM） */
  month: MonthKey;
  accountsById: ReadonlyMap<ID, Pick<Account, "currency">>;
  /** 依分類樹順序（決定分類行的排列） */
  categories: readonly Pick<Category, "id" | "parentId">[];
  primaryCurrency: CurrencyCode;
}

/**
 * 依已用與上限決定提示等級；用整數比較，不經過浮點數百分比。
 * alertPercent 為 null＝關閉門檻提醒，只分「正常」與「已超支」。
 */
export function budgetLevel(
  spent: number,
  limit: number,
  alertPercent: number | null,
): BudgetLevel {
  if (spent > limit) return "over";
  if (alertPercent !== null && spent * 100 >= limit * alertPercent) return "warning";
  return "ok";
}

/** 這一行範圍內（不看日期）的支出換算成主幣別；缺匯率回 null。不在範圍內回 undefined */
function lineExpense(
  line: BudgetLine,
  tx: Transaction,
  ctx: BudgetContext,
): number | null | undefined {
  // T12 退款是負的支出：記在退款當天、原支出的分類，從已用扣掉
  if (tx.type !== "expense" && !isRefund(tx)) return undefined;
  if (!(tx.categoryId && line.categoryIds.has(tx.categoryId))) return undefined;
  return (
    incomeExpenseEffect(tx, ctx.accountsById.get(tx.accountId), ctx.primaryCurrency)?.amount ?? null
  );
}

/** 這一行在 month 是否有結轉（開啟結轉，且 month 在起始月之後） */
export function budgetRollsOver(
  line: { rolloverSince?: MonthKey },
  month: MonthKey,
): line is { rolloverSince: MonthKey } {
  return !!line.rolloverSince && line.rolloverSince < month;
}

/**
 * X06：分類行帶進 ctx.month 的結轉 = Σ（rolloverSince … 上個月）每月的「上限 − 已用」。
 * 沒開結轉、或 ctx.month 不在起始月之後回傳 0。transactions 要包含那些月份的支出（見 budgetQueryRange）。
 */
export function budgetCarryOver(
  line: BudgetLine,
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): number {
  if (!budgetRollsOver(line, ctx.month)) return 0;
  const from = monthRange(line.rolloverSince).from;
  const before = monthRange(ctx.month).from;
  let months = 0;
  for (let m = line.rolloverSince; m < ctx.month; m = addMonths(m, 1)) months++;
  let spent = 0;
  for (const tx of transactions) {
    if (tx.date < from || tx.date >= before) continue;
    const base = lineExpense(line, tx, ctx);
    if (base) spent += base;
  }
  // 每個月的上限 − 已用加總起來，就是上限 × 月數 − 這段期間的總支出
  return line.limit * months - spent;
}

export function evaluateBudgetLine(
  budget: Budget,
  line: BudgetLine,
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): BudgetLineStatus {
  const { from, to } = monthRange(ctx.month);
  let spent = 0;
  let missingRateCount = 0;
  for (const tx of transactions) {
    if (tx.date < from || tx.date > to) continue;
    const base = lineExpense(line, tx, ctx);
    if (base === undefined) continue;
    if (base === null) missingRateCount++;
    else spent += base;
  }
  const carryOver = budgetCarryOver(line, transactions, ctx);
  const available = line.limit + carryOver;
  return {
    line,
    spent,
    carryOver,
    available,
    remaining: available - spent,
    // 額度 ≤ 0（結轉扣光了）時不除以 0，視為已用完
    percent: available > 0 ? Math.floor((spent * 100) / available) : 100,
    level: budgetLevel(spent, available, line.alertOff ? null : budgetAlertPercent(budget)),
    missingRateCount,
  };
}

/**
 * 總額這一行：頂層分類行的加總。頂層分類行少於兩行時回傳 null（總額就等於那一行，不重複列出、不重複提示）。
 */
export function budgetTotalStatus(
  budget: Budget,
  categoryLines: readonly BudgetLineStatus[],
  categories: readonly Pick<Category, "id" | "parentId">[],
): BudgetLineStatus | null {
  const top = topLevelBudgetCategoryIds(budget, categories);
  const parts = categoryLines.filter((l) => top.has(l.line.key));
  if (parts.length < 2) return null;
  const sum = (pick: (l: BudgetLineStatus) => number) => parts.reduce((n, l) => n + pick(l), 0);
  const categoryIds = new Set<ID>(parts.flatMap((l) => [...l.line.categoryIds]));
  const line: BudgetLine = {
    key: TOTAL_LINE_KEY,
    limit: sum((l) => l.line.limit),
    categoryIds,
    ...(budget.totalAlertOff ? { alertOff: true as const } : {}),
  };
  const spent = sum((l) => l.spent);
  const carryOver = sum((l) => l.carryOver);
  const available = line.limit + carryOver;
  return {
    line,
    spent,
    carryOver,
    available,
    remaining: available - spent,
    percent: available > 0 ? Math.floor((spent * 100) / available) : 100,
    level: budgetLevel(spent, available, line.alertOff ? null : budgetAlertPercent(budget)),
    missingRateCount: sum((l) => l.missingRateCount),
  };
}

export function evaluateBudget(
  budget: Budget,
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): BudgetStatus {
  const lines = budgetLines(budget, ctx.categories).map((line) =>
    evaluateBudgetLine(budget, line, transactions, ctx),
  );
  const total = budgetTotalStatus(budget, lines, ctx.categories);
  return { budget, lines: total ? [total, ...lines] : lines };
}

/** 方案列表順序：依名稱 */
export function compareBudgets(a: Budget, b: Budget): number {
  const byName = a.name.localeCompare(b.name, "zh-Hant");
  if (byName !== 0) return byName;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function evaluateBudgets(
  budgets: readonly Budget[],
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): BudgetStatus[] {
  return [...budgets].sort(compareBudgets).map((b) => evaluateBudget(b, transactions, ctx));
}

/** 首頁提示的一項：某個方案的某一行 */
export interface BudgetAlert extends BudgetLineStatus {
  budget: Budget;
}

/** 首頁要提示的行（攤平所有方案）：超支的在前，再依百分比由高到低 */
export function budgetAlerts(statuses: readonly BudgetStatus[]): BudgetAlert[] {
  return statuses
    .flatMap((s) => s.lines.map((l) => ({ ...l, budget: s.budget })))
    .filter((a) => a.level !== "ok")
    .sort((a, b) => (a.level !== b.level ? (a.level === "over" ? -1 : 1) : b.percent - a.percent));
}

/** 要讀交易的期間：本月；有任何一行開啟結轉時從最早的結轉起始月開始。沒有方案回傳 null */
export function budgetQueryRange(
  budgets: readonly Pick<Budget, "categoryLimits">[],
  month: MonthKey,
): { from: ISODate; to: ISODate } | null {
  if (budgets.length === 0) return null;
  const range = monthRange(month);
  let from = range.from;
  for (const b of budgets) {
    for (const l of b.categoryLimits) {
      if (budgetRollsOver(l, month)) {
        const start = monthRange(l.rolloverSince).from;
        if (start < from) from = start;
      }
    }
  }
  return { from, to: range.to };
}

/**
 * 首頁提示的「知道了」：記住按下當時的「方案 + 行 + 月份 + 等級」。之後同一行升級（接近 → 超支）
 * 或到了下個月又接近上限，key 不同，就會再提示一次。
 */
export function budgetAlertKey(
  alert: { budget: Pick<Budget, "id">; line: Pick<BudgetLine, "key">; level: BudgetLevel },
  month: MonthKey,
) {
  return `${alert.budget.id}:${alert.line.key}:${month}:${alert.level}`;
}

/** 還沒按過「知道了」的提示 */
export function undismissedBudgetAlerts(
  alerts: readonly BudgetAlert[],
  month: MonthKey,
  dismissed: ReadonlySet<string>,
): BudgetAlert[] {
  return alerts.filter((a) => !dismissed.has(budgetAlertKey(a, month)));
}
