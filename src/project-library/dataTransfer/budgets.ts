/**
 * X05 預算的規則：範圍、期間、已用金額與提示等級。預算頁與首頁超支提示共用，
 * 「超支有提示；跨月重新計算」的數字驗證都在 budgets.test.ts。
 *
 * - 只計支出（type === "expense"）：收入（含「退款」分類）與轉帳都不計入；轉帳手續費是一般支出，照算。
 *   T12 退款（refundOfId）當負的支出，從退款當天所屬期間、原支出的分類與專案扣掉（已用可能因此變少）。
 * - 金額換算成主幣別：主幣別帳戶用 amount，外幣用交易上存的 baseAmount（currency.ts 的 baseAmountOf）；
 *   缺匯率的舊外幣交易不計入，回報筆數讓畫面標示。
 * - 跨月重新計算：已用金額不存在任何地方，每次都依「選的月份」從交易即時算出，換月自然歸零。
 * - 提示：已用 ≥ 上限 × alertPercent%（預設 80%）是「接近上限」；超過上限是「已超支」；剛好用完算接近上限。
 *
 * ## X06 結轉
 * 開啟結轉的每月預算（rolloverSince 有值），本月可用額度 = 上限 + 結轉；
 * 結轉 = 從 rolloverSince 到上個月，每個月「上限 − 已用」的加總（剩餘帶入為正、超支扣減為負）。
 * 等同「上月可用 − 上月已用」一路往下帶，但每次都從交易重算，不存任何累計值：
 * 改了前幾個月的交易，之後每個月的結轉自動跟著變（跨月重新計算）。
 * - 用目前的上限回推每一個月（沒有存歷史上限）：改上限會連過去月份的剩餘一起重算。
 * - rolloverSince 當月本身沒有結轉（從它的剩餘開始往下帶）；看 rolloverSince 之前的月份也沒有結轉。
 * - 超支多到額度變成 0 或負數時，該月任何支出都算超支；已用百分比顯示 100%。
 * - 前幾個月缺匯率的外幣支出照樣不計入（同已用金額的規則），缺匯率筆數只回報本月的。
 */
import dayjs from "dayjs";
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

export class BudgetRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "BudgetRuleError";
  }
}

export type BudgetScope = "total" | "category" | "project";

export function budgetScope(budget: Pick<Budget, "categoryIds" | "projectId">): BudgetScope {
  if (budget.projectId) return "project";
  if (budget.categoryIds && budget.categoryIds.length > 0) return "category";
  return "total";
}

export function budgetAlertPercent(budget: Pick<Budget, "alertPercent">): number {
  return budget.alertPercent ?? DEFAULT_BUDGET_ALERT_PERCENT;
}

/** 寫入前檢查，訊息直接給使用者看 */
export function validateBudget(budget: Budget): void {
  const name = budget.name.trim();
  if (!name) throw new BudgetRuleError("請輸入預算名稱");
  if (name.length > BUDGET_NAME_MAX_LENGTH) {
    throw new BudgetRuleError(`預算名稱最多 ${BUDGET_NAME_MAX_LENGTH} 個字`);
  }
  if (!Number.isSafeInteger(budget.limit) || budget.limit <= 0) {
    throw new BudgetRuleError("上限要是大於 0 的金額");
  }
  if (!["monthly", "yearly", "custom"].includes(budget.period)) {
    throw new BudgetRuleError("預算期間不正確");
  }
  if (budget.period === "custom" && !budget.projectId) {
    throw new BudgetRuleError("「整個專案」只能用在專案預算");
  }
  if (budget.categoryIds && budget.categoryIds.length === 0) {
    throw new BudgetRuleError("請至少選一個分類");
  }
  if (budget.rolloverSince !== undefined) {
    if (budget.period !== "monthly") throw new BudgetRuleError("結轉只能用在每月預算");
    if (!isValidMonthKey(budget.rolloverSince)) throw new BudgetRuleError("結轉起始月份不正確");
  }
  const { alertPercent } = budget;
  if (
    alertPercent !== undefined &&
    (!Number.isSafeInteger(alertPercent) || alertPercent < 1 || alertPercent > 100)
  ) {
    throw new BudgetRuleError("提示門檻要是 1 到 100 的整數");
  }
}

/** 預算在某個月份要看的期間（含頭含尾）；custom（整個專案）不限日期 */
export function budgetPeriodRange(
  budget: Pick<Budget, "period">,
  month: MonthKey,
): { from?: ISODate; to?: ISODate } {
  if (budget.period === "monthly") return monthRange(month);
  if (budget.period === "yearly") {
    const year = dayjs(`${month}-01`).year();
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  return {};
}

/** 分類預算的分類（含所選主分類的子分類）；不是分類預算回傳 undefined（不限分類） */
export function expandBudgetCategories(
  budget: Pick<Budget, "categoryIds">,
  categories: readonly Pick<Category, "id" | "parentId">[],
): Set<ID> | undefined {
  if (!budget.categoryIds || budget.categoryIds.length === 0) return undefined;
  const ids = new Set(budget.categoryIds);
  for (const c of categories) if (c.parentId && ids.has(c.parentId)) ids.add(c.id);
  return ids;
}

export type BudgetLevel = "ok" | "warning" | "over";

export interface BudgetStatus {
  budget: Budget;
  /** 已用（主幣別整數最小單位） */
  spent: number;
  /** X06 從之前月份帶來的結轉；正數是剩餘帶入、負數是超支扣減，沒開結轉為 0 */
  carryOver: number;
  /** 本期可用額度 = 上限 + 結轉 */
  available: number;
  /** 可用額度 − 已用；超支時為負 */
  remaining: number;
  /** 已用占可用額度的百分比（無條件捨去），可超過 100；額度 ≤ 0 時為 100 */
  percent: number;
  level: BudgetLevel;
  /** 外幣支出缺匯率而沒有計入的筆數 */
  missingRateCount: number;
}

export interface BudgetContext {
  /** 要看哪個月（YYYY-MM）；custom 預算忽略 */
  month: MonthKey;
  accountsById: ReadonlyMap<ID, Pick<Account, "currency">>;
  categories: readonly Pick<Category, "id" | "parentId">[];
  primaryCurrency: CurrencyCode;
}

/** 依已用與上限決定提示等級；用整數比較，不經過浮點數百分比 */
export function budgetLevel(spent: number, limit: number, alertPercent: number): BudgetLevel {
  if (spent > limit) return "over";
  if (spent * 100 >= limit * alertPercent) return "warning";
  return "ok";
}

/** 預算範圍內（不看日期）的支出換算成主幣別；缺匯率回 null。不在範圍內回 undefined */
function budgetExpense(
  budget: Budget,
  tx: Transaction,
  categoryIds: Set<ID> | undefined,
  ctx: BudgetContext,
): number | null | undefined {
  // T12 退款是負的支出：記在退款當天、原支出的分類與專案，從已用扣掉
  if (tx.type !== "expense" && !isRefund(tx)) return undefined;
  if (budget.projectId && tx.projectId !== budget.projectId) return undefined;
  if (categoryIds && !(tx.categoryId && categoryIds.has(tx.categoryId))) return undefined;
  return (
    incomeExpenseEffect(tx, ctx.accountsById.get(tx.accountId), ctx.primaryCurrency)?.amount ?? null
  );
}

/** 這個預算在 month 是否有結轉（開啟結轉的每月預算，且 month 在起始月之後） */
export function budgetRollsOver(
  budget: Pick<Budget, "period" | "rolloverSince">,
  month: MonthKey,
): budget is Pick<Budget, "period"> & { rolloverSince: MonthKey } {
  return budget.period === "monthly" && !!budget.rolloverSince && budget.rolloverSince < month;
}

/**
 * X06：帶進 ctx.month 的結轉 = Σ（rolloverSince … 上個月）每月的「上限 − 已用」。
 * 沒開結轉、或 ctx.month 不在起始月之後回傳 0。transactions 要包含那些月份的支出（見 budgetQueryRange）。
 */
export function budgetCarryOver(
  budget: Budget,
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): number {
  if (!budgetRollsOver(budget, ctx.month)) return 0;
  const from = monthRange(budget.rolloverSince).from;
  const before = monthRange(ctx.month).from;
  const categoryIds = expandBudgetCategories(budget, ctx.categories);
  let months = 0;
  for (let m = budget.rolloverSince; m < ctx.month; m = addMonths(m, 1)) months++;
  let spent = 0;
  for (const tx of transactions) {
    if (tx.date < from || tx.date >= before) continue;
    const base = budgetExpense(budget, tx, categoryIds, ctx);
    if (base) spent += base;
  }
  // 每個月的上限 − 已用加總起來，就是上限 × 月數 − 這段期間的總支出
  return budget.limit * months - spent;
}

export function evaluateBudget(
  budget: Budget,
  transactions: readonly Transaction[],
  ctx: BudgetContext,
): BudgetStatus {
  const { from, to } = budgetPeriodRange(budget, ctx.month);
  const categoryIds = expandBudgetCategories(budget, ctx.categories);
  let spent = 0;
  let missingRateCount = 0;
  for (const tx of transactions) {
    if ((from && tx.date < from) || (to && tx.date > to)) continue;
    const base = budgetExpense(budget, tx, categoryIds, ctx);
    if (base === undefined) continue;
    if (base === null) missingRateCount++;
    else spent += base;
  }
  const carryOver = budgetCarryOver(budget, transactions, ctx);
  const available = budget.limit + carryOver;
  return {
    budget,
    spent,
    carryOver,
    available,
    remaining: available - spent,
    // 額度 ≤ 0（上限不合法，或結轉扣光了）時不除以 0，視為已用完
    percent: available > 0 ? Math.floor((spent * 100) / available) : 100,
    level: budgetLevel(spent, available, budgetAlertPercent(budget)),
    missingRateCount,
  };
}

/** 預算列表順序：總預算、分類、專案，同類依名稱 */
export function compareBudgets(a: Budget, b: Budget): number {
  const order: Record<BudgetScope, number> = { total: 0, category: 1, project: 2 };
  const byScope = order[budgetScope(a)] - order[budgetScope(b)];
  if (byScope !== 0) return byScope;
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

/** 首頁要提示的預算：超支的在前，再依百分比由高到低 */
export function budgetAlerts(statuses: readonly BudgetStatus[]): BudgetStatus[] {
  return statuses
    .filter((s) => s.level !== "ok")
    .sort((a, b) => (a.level !== b.level ? (a.level === "over" ? -1 : 1) : b.percent - a.percent));
}

/**
 * 算預算要讀的交易期間：每月、每年預算取聯集（該月或該年；開啟結轉的每月預算從結轉起始月開始）；有「整個專案」預算時回傳 null，
 * 代表要另外讀那些專案的全部交易（見 budgetProjectIdsWithoutPeriod）。
 */
export function budgetQueryRange(
  budgets: readonly Pick<Budget, "period" | "rolloverSince">[],
  month: MonthKey,
): { from: ISODate; to: ISODate } | null {
  const ranges = budgets
    .filter((b) => b.period !== "custom")
    .map((b) => {
      const range = budgetPeriodRange(b, month) as { from: ISODate; to: ISODate };
      // X06：結轉要讀從起始月到本月的支出
      return budgetRollsOver(b, month)
        ? { from: monthRange(b.rolloverSince).from, to: range.to }
        : range;
    });
  if (ranges.length === 0) return null;
  return {
    from: ranges.reduce((m, r) => (r.from < m ? r.from : m), ranges[0].from),
    to: ranges.reduce((m, r) => (r.to > m ? r.to : m), ranges[0].to),
  };
}

/** 「整個專案」預算的專案 id，這些要依 projectId 讀全部交易 */
export function budgetProjectIdsWithoutPeriod(budgets: readonly Budget[]): ID[] {
  return [
    ...new Set(
      budgets.filter((b) => b.period === "custom" && b.projectId).map((b) => b.projectId!),
    ),
  ];
}

/**
 * 首頁提示的「知道了」：記住按下當時的「預算 + 月份 + 等級」。之後同一個預算升級（接近 → 超支）
 * 或到了下個月又接近上限，key 不同，就會再提示一次。
 */
export function budgetAlertKey(status: Pick<BudgetStatus, "budget" | "level">, month: MonthKey) {
  return `${status.budget.id}:${month}:${status.level}`;
}

/** 還沒按過「知道了」的提示 */
export function undismissedBudgetAlerts(
  alerts: readonly BudgetStatus[],
  month: MonthKey,
  dismissed: ReadonlySet<string>,
): BudgetStatus[] {
  return alerts.filter((s) => !dismissed.has(budgetAlertKey(s, month)));
}
