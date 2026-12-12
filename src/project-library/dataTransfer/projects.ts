/**
 * 專案（X04）的規則：旅行、裝修等跨分類的分組。專案管理頁、記帳表單、專案頁共用；
 * R05 專案報表、X05 專案預算也從這裡取專案的交易與總額。
 *
 * 刪除規則比照分類（C01）：有交易的專案只能封存不能刪，這樣刪除不會默默改到任何交易，
 * 舊交易的 projectId 也不會指到不存在的專案。沒有交易的專案可以直接刪。
 * 封存只影響記帳選單（selectableProjects），專案頁與報表照常可看。
 */
import type {
  Account,
  Budget,
  CurrencyCode,
  ID,
  ISODate,
  Project,
  RecurringRule,
  Transaction,
} from "../interface/ledger";
import { LedgerIntegrityError } from "./ledgerIntegrity";
import { sumIncomeExpenseInBase } from "./currency";
import type { IncomeExpenseSummary } from "./transactions";

export const PROJECT_NAME_MAX_LENGTH = 30;

/** 專案寫入前的檢查錯誤，訊息直接給使用者看 */
export class ProjectRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "ProjectRuleError";
  }
}

export type ProjectDeleteBlocker = "has-transactions" | "has-recurring" | "has-budgets";

/**
 * 刪除被擋下：有交易的專案只能封存；被週期規則（X01）或預算（X05）引用時要先改掉引用，
 * 否則規則會產生指向不存在專案的交易、預算會算不到東西。
 */
export class ProjectInUseError extends LedgerIntegrityError {
  constructor(
    readonly projectId: ID,
    readonly count: number,
    readonly reason: ProjectDeleteBlocker = "has-transactions",
  ) {
    super(
      reason === "has-transactions"
        ? `專案 ${projectId} 有 ${count} 筆交易，只能封存不能刪除`
        : reason === "has-recurring"
          ? `有 ${count} 個週期規則使用這個專案，請先修改或刪除規則`
          : `有 ${count} 個預算使用這個專案，請先修改或刪除預算`,
    );
    this.name = "ProjectInUseError";
  }
}

export function assertCanDeleteProject(
  id: ID,
  transactionCount: number,
  references: { recurringCount?: number; budgetCount?: number } = {},
): void {
  if (transactionCount > 0) throw new ProjectInUseError(id, transactionCount);
  const { recurringCount = 0, budgetCount = 0 } = references;
  if (recurringCount > 0) throw new ProjectInUseError(id, recurringCount, "has-recurring");
  if (budgetCount > 0) throw new ProjectInUseError(id, budgetCount, "has-budgets");
}

/** 引用這個專案的週期規則與預算數 */
export function countProjectReferences(
  projectId: ID,
  data: { recurring: readonly RecurringRule[]; budgets: readonly Budget[] },
): { recurringCount: number; budgetCount: number } {
  return {
    recurringCount: data.recurring.filter((r) => r.template.projectId === projectId).length,
    budgetCount: data.budgets.filter((b) => b.projectId === projectId).length,
  };
}

const isISODate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * 名稱必填、不超過上限、跟其他專案（含封存的）不重複（前後空白與大小寫不計）；
 * 起訖日期都可省略，有填必須是 YYYY-MM-DD，兩個都有時開始不能晚於結束。
 */
export function validateProject(project: Project, projects: readonly Project[]): void {
  const name = project.name.trim();
  if (!name) throw new ProjectRuleError("請輸入專案名稱");
  if (name.length > PROJECT_NAME_MAX_LENGTH) {
    throw new ProjectRuleError(`專案名稱最多 ${PROJECT_NAME_MAX_LENGTH} 個字`);
  }
  const key = name.toLowerCase();
  if (projects.some((p) => p.id !== project.id && p.name.trim().toLowerCase() === key)) {
    throw new ProjectRuleError(`已經有名為「${name}」的專案`);
  }
  for (const date of [project.startDate, project.endDate]) {
    if (date !== undefined && !isISODate(date)) throw new ProjectRuleError("日期格式不正確");
  }
  if (project.startDate && project.endDate && project.startDate > project.endDate) {
    throw new ProjectRuleError("開始日期不能晚於結束日期");
  }
}

/**
 * 專案排序：未封存在前；同組依開始日期新的在前（沒填開始日期的排在有填的後面），
 * 再依名稱、id 讓順序穩定。專案沒有 sortOrder：數量少、多半一次只用一兩個，依時間排最直覺。
 */
export function compareProjects(a: Project, b: Project): number {
  if (a.archived !== b.archived) return a.archived ? 1 : -1;
  if (a.startDate !== b.startDate) {
    if (a.startDate === undefined) return 1;
    if (b.startDate === undefined) return -1;
    return a.startDate < b.startDate ? 1 : -1;
  }
  const byName = a.name.localeCompare(b.name, "zh-Hant");
  if (byName !== 0) return byName;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * 記帳選單可選的專案：排除封存的，依 compareProjects 排序。
 * 編輯舊交易時把原本的 projectId 當 keepId，已封存也仍出現在選單，表單才選得回原值（比照 selectableAccounts）。
 */
export function selectableProjects(projects: readonly Project[], keepId?: ID): Project[] {
  return projects.filter((p) => !p.archived || p.id === keepId).sort(compareProjects);
}

/** 日期是否在專案期間內（含頭含尾）；沒填的一端不限 */
export function isDateInProjectPeriod(project: Project, date: ISODate): boolean {
  if (project.startDate && date < project.startDate) return false;
  if (project.endDate && date > project.endDate) return false;
  return true;
}

/** 期間文字，例如「2026-01-01 – 2026-01-05」「2026-01-01 起」「至 2026-01-05」；都沒填回 undefined */
export function formatProjectPeriod(project: Pick<Project, "startDate" | "endDate">) {
  const { startDate, endDate } = project;
  if (startDate && endDate) return `${startDate} – ${endDate}`;
  if (startDate) return `${startDate} 起`;
  if (endDate) return `至 ${endDate}`;
  return undefined;
}

export interface ProjectSummary extends IncomeExpenseSummary {
  /** 所屬交易筆數（含轉帳、外幣） */
  count: number;
  /** 其中的轉帳筆數：列出但不計入收支 */
  transferCount: number;
  /** 外幣收支缺匯率（沒有 baseAmount）或帳戶已不存在而沒有計入總額的筆數（同 sumIncomeExpenseInBase） */
  missingRateCount: number;
  /** 所屬交易實際的第一天、最後一天；沒有交易時是 undefined */
  firstDate?: ISODate;
  lastDate?: ISODate;
}

/**
 * 專案總額 = 所屬交易（projectId 相符）換算成主幣別後的收支加總。
 * - 轉帳只是錢在自己帳戶之間移動，不計入收入或支出（同 sumIncomeExpense）。
 * - 幣別（T13）：與首頁、搜尋同一條規則，外幣收支用交易上存的 baseAmount（sumIncomeExpenseInBase），
 *   缺匯率的不猜、不計入，另計 missingRateCount。
 * - 不看專案的起訖日期：期間外記的交易一樣屬於這個專案（記帳表單只提示、不阻擋）。
 */
export function summarizeProject(
  projectId: ID,
  transactions: readonly Transaction[],
  options: {
    accountsById: ReadonlyMap<ID, Pick<Account, "currency">>;
    primaryCurrency: CurrencyCode;
  },
): ProjectSummary {
  const own = transactions.filter((t) => t.projectId === projectId);
  let firstDate: ISODate | undefined;
  let lastDate: ISODate | undefined;
  for (const t of own) {
    if (!firstDate || t.date < firstDate) firstDate = t.date;
    if (!lastDate || t.date > lastDate) lastDate = t.date;
  }
  const { summary, missingRateCount } = sumIncomeExpenseInBase(
    own,
    options.accountsById,
    options.primaryCurrency,
  );
  return {
    ...summary,
    count: own.length,
    transferCount: own.filter((t) => t.type === "transfer").length,
    missingRateCount,
    firstDate,
    lastDate,
  };
}
