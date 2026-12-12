/**
 * 專案（X04）的規則：旅行、裝修等跨分類的分組。專案管理頁、記帳表單、專案頁共用；
 * R05 專案報表、X05 專案預算也從這裡取專案的交易與總額。
 *
 * 刪除規則比照分類（C01）：有交易的專案只能封存不能刪，這樣刪除不會默默改到任何交易，
 * 舊交易的 projectId 也不會指到不存在的專案。沒有交易的專案可以直接刪。
 * 封存只影響記帳選單（selectableProjects），專案頁與報表照常可看。
 */
import type { CurrencyCode, ID, ISODate, Project, Transaction } from "../interface/ledger";
import { LedgerIntegrityError } from "./ledgerIntegrity";
import { sumIncomeExpense, type IncomeExpenseSummary } from "./transactions";

export const PROJECT_NAME_MAX_LENGTH = 30;

/** 專案寫入前的檢查錯誤，訊息直接給使用者看 */
export class ProjectRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "ProjectRuleError";
  }
}

/** 刪除被擋下：有交易的專案只能封存 */
export class ProjectInUseError extends LedgerIntegrityError {
  constructor(
    readonly projectId: ID,
    readonly count: number,
  ) {
    super(`專案 ${projectId} 有 ${count} 筆交易，只能封存不能刪除`);
    this.name = "ProjectInUseError";
  }
}

export function assertCanDeleteProject(id: ID, transactionCount: number): void {
  if (transactionCount > 0) throw new ProjectInUseError(id, transactionCount);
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
  /** 非主幣別帳戶（或帳戶已不存在）的收支筆數：列出但不計入總額（T13 之前不換算） */
  excludedForeignCount: number;
  /** 所屬交易實際的第一天、最後一天；沒有交易時是 undefined */
  firstDate?: ISODate;
  lastDate?: ISODate;
}

/**
 * 專案總額 = 所屬交易（projectId 相符）的收支加總。
 * - 轉帳只是錢在自己帳戶之間移動，不計入收入或支出（同 sumIncomeExpense）。
 * - 幣別比照 L01（buildMonthlyLedger）：只計轉出帳戶是主幣別的交易，外幣交易計入筆數但不計入總額。
 *   T13 合併後改成換算主幣別。
 * - 不看專案的起訖日期：期間外記的交易一樣屬於這個專案（記帳表單只提示、不阻擋）。
 */
export function summarizeProject(
  projectId: ID,
  transactions: readonly Transaction[],
  options: { mainAccountIds: ReadonlySet<ID> },
): ProjectSummary {
  const own = transactions.filter((t) => t.projectId === projectId);
  const counted = own.filter((t) => options.mainAccountIds.has(t.accountId));
  let firstDate: ISODate | undefined;
  let lastDate: ISODate | undefined;
  for (const t of own) {
    if (!firstDate || t.date < firstDate) firstDate = t.date;
    if (!lastDate || t.date > lastDate) lastDate = t.date;
  }
  return {
    ...sumIncomeExpense(counted),
    count: own.length,
    transferCount: own.filter((t) => t.type === "transfer").length,
    excludedForeignCount: own.filter(
      (t) => t.type !== "transfer" && !options.mainAccountIds.has(t.accountId),
    ).length,
    firstDate,
    lastDate,
  };
}

/** 主幣別帳戶的 id 集合，給 summarizeProject 與列表小計用 */
export function mainCurrencyAccountIds(
  accounts: readonly { id: ID; currency: CurrencyCode }[],
  mainCurrency: CurrencyCode,
): Set<ID> {
  return new Set(accounts.filter((a) => a.currency === mainCurrency).map((a) => a.id));
}
