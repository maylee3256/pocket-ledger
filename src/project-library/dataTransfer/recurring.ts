/**
 * X01 週期交易的規則：週期日期、補產生、驗證與說明文字。兩種資料來源的 runRecurringRules 共用，
 * 「補產生不重複；月底日期正確」的數字驗證都在 recurring.test.ts。
 *
 * ## 日期
 * 第 k 期 = anchorDate + k × interval 個單位（天、週、月、年），每一期都從起算日直接算，不由上一期往後推。
 * dayjs 加月份時會把不存在的日期夾到月底：1/31 + 1 個月 = 2/28（閏年 2/29），+2 個月 = 3/31。
 * 年規則同理：2/29 起算的每年規則，平年記在 2/28，閏年回到 2/29。
 *
 * ## 不重複
 * 1. 產生的交易 id 由「規則 id + 日期」決定（recurringTransactionId），同一期永遠是同一個 id；
 *    資料來源寫入前會略過已存在的 id，所以就算 nextDate 沒推進成功、重跑也不會多一筆，
 *    也不會蓋掉使用者改過的那一筆。
 * 2. 寫入交易與推進 nextDate 在同一個資料庫交易內：中途失敗整個回滾，下次開啟從同一期重來。
 *    App 同時開兩個分頁時，IndexedDB 的讀寫交易會排隊，第二個讀到的已經是推進後的 nextDate。
 * 3. 使用者刪掉某一期的交易後不會再補回來：nextDate 已經在它之後。
 *
 * ## 外幣
 * 範本存記帳當下的匯率（template.rate），每期都用這個匯率重算 baseAmount 並固定在該筆交易上。
 * 不自動抓匯率（App 不連網路）；實際扣款匯率不同時，打開那一筆改匯率即可，改規則的匯率只影響之後的期數。
 * 範本沒有匯率（或帳戶已不是外幣）時照常產生，報表以既有規則標示「缺匯率」。
 */
import dayjs from "dayjs";
import type {
  Account,
  CurrencyCode,
  ID,
  ISODate,
  RecurringFrequency,
  RecurringRule,
  Transaction,
} from "../interface/ledger";
import { convertAmount } from "./currency";
import { assertValidTransaction, LedgerIntegrityError } from "./ledgerIntegrity";
import { isValidISODate } from "./transactions";

export class RecurringRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "RecurringRuleError";
  }
}

export const RECURRING_INTERVAL_MAX = 99;

/**
 * 單一規則一次最多補幾期。正常情況遠低於此（每天的規則一年也才 366 期）；
 * 只是防止資料異常時無限迴圈。超過的部分 nextDate 停在下一個沒產生的期數，下次開啟接著補。
 */
export const RECURRING_MAX_OCCURRENCES_PER_RUN = 3700;

export const RECURRING_FREQUENCY_OPTIONS: readonly { value: RecurringFrequency; label: string }[] =
  [
    { value: "daily", label: "每天" },
    { value: "weekly", label: "每週" },
    { value: "monthly", label: "每月" },
    { value: "yearly", label: "每年" },
  ];

const UNIT: Record<RecurringFrequency, { unit: "day" | "month" | "year"; size: number }> = {
  daily: { unit: "day", size: 1 },
  weekly: { unit: "day", size: 7 },
  monthly: { unit: "month", size: 1 },
  yearly: { unit: "year", size: 1 },
};

const FORMAT = "YYYY-MM-DD";

/** 規則的起算日；舊資料沒有 anchorDate 時用 nextDate */
export function recurringAnchor(rule: Pick<RecurringRule, "anchorDate" | "nextDate">): ISODate {
  return rule.anchorDate ?? rule.nextDate;
}

/** 第 index 期（從 0 起算）的日期；月、年遇到不存在的日期記在月底 */
export function occurrenceDate(
  anchor: ISODate,
  frequency: RecurringFrequency,
  interval: number,
  index: number,
): ISODate {
  const { unit, size } = UNIT[frequency];
  return dayjs(anchor)
    .add(index * interval * size, unit)
    .format(FORMAT);
}

/**
 * 第一個日期 ≥ date 的期數。先用日期差估一個不會超過答案的起點，再往後走幾步，
 * 每天的規則跑了好幾年也不必從第 0 期數起。
 */
function firstIndexOnOrAfter(
  anchor: ISODate,
  frequency: RecurringFrequency,
  interval: number,
  date: ISODate,
): number {
  if (date <= anchor) return 0;
  const { unit, size } = UNIT[frequency];
  const units = dayjs(date).diff(dayjs(anchor), unit);
  let index = Math.max(0, Math.floor(units / (interval * size)) - 1);
  while (occurrenceDate(anchor, frequency, interval, index) < date) index++;
  return index;
}

/** 規則已經結束：下一期在結束日之後 */
export function isRecurringRuleEnded(rule: Pick<RecurringRule, "nextDate" | "endDate">): boolean {
  return rule.endDate !== undefined && rule.nextDate > rule.endDate;
}

/** 某一期產生的交易 id；同一條規則同一天只會有一筆，重跑時用它判斷已產生過 */
export function recurringTransactionId(ruleId: ID, date: ISODate): ID {
  return `recurring-${ruleId}-${date}`;
}

export interface RecurringRunContext {
  /** 補產生到這天（含），當地日期 */
  today: ISODate;
  /** 產生的交易的 createdAt／updatedAt */
  now: number;
  accountsById: ReadonlyMap<ID, Pick<Account, "currency">>;
  primaryCurrency: CurrencyCode;
}

/** 範本 → 某一期的交易；外幣收支用範本的匯率重算 baseAmount（見檔頭） */
export function transactionFromTemplate(
  rule: Pick<RecurringRule, "id" | "template">,
  date: ISODate,
  ctx: Pick<RecurringRunContext, "now" | "accountsById" | "primaryCurrency">,
): Transaction {
  const { rate } = rule.template;
  const tx: Transaction = {
    ...rule.template,
    id: recurringTransactionId(rule.id, date),
    date,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  // 不帶進交易的欄位：time（週期交易沒有時間）、手續費關聯，以及要依當期重算的換算結果
  delete tx.time;
  delete tx.feeForTransferId;
  delete tx.settlementForTransferId;
  delete tx.debtClearingId;
  delete tx.rate;
  delete tx.baseAmount;
  for (const key of Object.keys(tx) as (keyof Transaction)[]) {
    if (tx[key] === undefined) delete tx[key];
  }
  if (tx.type === "transfer" || !rate) return tx;
  const currency = ctx.accountsById.get(tx.accountId)?.currency;
  if (!currency || currency === ctx.primaryCurrency) return tx;
  const base = convertAmount(tx.amount, currency, rate, ctx.primaryCurrency);
  if (base !== null) {
    tx.rate = rate;
    tx.baseAmount = base;
  }
  return tx;
}

export interface RecurringRulePlan {
  /** 推進 nextDate 後的規則（也補上 anchorDate） */
  rule: RecurringRule;
  /** 這次到期的各期交易，依日期遞增 */
  transactions: Transaction[];
}

/**
 * 一條規則補產生到 today：回傳要寫入的交易與更新後的規則；沒有到期或已結束且不必更新時回傳 null。
 * 不看資料庫裡已有哪些交易，「已存在的 id 略過」由資料來源在同一個寫入交易內處理。
 */
export function planRecurringRule(
  rule: RecurringRule,
  ctx: RecurringRunContext,
): RecurringRulePlan | null {
  if (rule.nextDate > ctx.today) return null;
  const anchor = recurringAnchor(rule);
  const { frequency, interval } = rule;
  let index = firstIndexOnOrAfter(anchor, frequency, interval, rule.nextDate);
  let date = occurrenceDate(anchor, frequency, interval, index);
  const transactions: Transaction[] = [];
  while (
    date <= ctx.today &&
    (rule.endDate === undefined || date <= rule.endDate) &&
    transactions.length < RECURRING_MAX_OCCURRENCES_PER_RUN
  ) {
    transactions.push(transactionFromTemplate(rule, date, ctx));
    index++;
    date = occurrenceDate(anchor, frequency, interval, index);
  }
  const next: RecurringRule = { ...rule, anchorDate: anchor, nextDate: date };
  if (transactions.length === 0 && next.nextDate === rule.nextDate && rule.anchorDate === anchor) {
    return null;
  }
  return { rule: next, transactions };
}

/** 全部規則一起規劃；只回傳有變動的規則 */
export function planRecurringRun(
  rules: readonly RecurringRule[],
  ctx: RecurringRunContext,
): RecurringRulePlan[] {
  return rules.map((r) => planRecurringRule(r, ctx)).filter((p) => p !== null);
}

export interface RecurringRunResult {
  /** 這次新增的交易筆數（已存在而略過的不算） */
  created: number;
  /** 有新增交易的規則 id */
  ruleIds: ID[];
}

/**
 * 寫入前檢查規則：頻率、間隔、日期格式、範本金額與帳戶。訊息直接給使用者看。
 * 已結束（nextDate > endDate）的規則仍合法，才能照常改名、改金額後存回。
 */
export function validateRecurringRule(rule: RecurringRule): void {
  if (!UNIT[rule.frequency]) throw new RecurringRuleError("請選擇重複的頻率");
  if (
    !Number.isSafeInteger(rule.interval) ||
    rule.interval < 1 ||
    rule.interval > RECURRING_INTERVAL_MAX
  ) {
    throw new RecurringRuleError(`間隔要是 1 到 ${RECURRING_INTERVAL_MAX} 的整數`);
  }
  for (const date of [rule.nextDate, rule.anchorDate, rule.endDate]) {
    if (date !== undefined && !isValidISODate(date)) {
      throw new RecurringRuleError("日期格式不正確");
    }
  }
  const anchor = recurringAnchor(rule);
  if (rule.anchorDate !== undefined && rule.anchorDate > rule.nextDate) {
    throw new RecurringRuleError("起算日不能晚於下一次日期");
  }
  if (rule.endDate !== undefined && rule.endDate < anchor) {
    throw new RecurringRuleError("結束日期不能早於第一次的日期");
  }
  const { template } = rule;
  if (!["expense", "income", "transfer"].includes(template.type)) {
    throw new RecurringRuleError("交易類型不正確");
  }
  if (!template.accountId) throw new RecurringRuleError("請選擇帳戶");
  if (template.type === "transfer") {
    if (!template.toAccountId) throw new RecurringRuleError("請選擇轉入帳戶");
    if (template.toAccountId === template.accountId) {
      throw new RecurringRuleError("轉出與轉入帳戶不能相同");
    }
  }
  assertValidTransaction({ id: `週期 ${rule.id}`, ...template });
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 給列表與表單的說明，例如「每月 31 日（小月記在月底）」「每 2 週（週三）」 */
export function describeRecurrence(
  rule: Pick<RecurringRule, "frequency" | "interval" | "anchorDate" | "nextDate">,
): string {
  const anchor = dayjs(recurringAnchor(rule));
  const n = rule.interval;
  const day = anchor.date();
  switch (rule.frequency) {
    case "daily":
      return n === 1 ? "每天" : `每 ${n} 天`;
    case "weekly": {
      const weekday = `週${WEEKDAYS[anchor.day()]}`;
      return n === 1 ? `每${weekday}` : `每 ${n} 週（${weekday}）`;
    }
    case "monthly": {
      const base = n === 1 ? `每月 ${day} 日` : `每 ${n} 個月的 ${day} 日`;
      return day >= 29 ? `${base}（小月記在月底）` : base;
    }
    case "yearly": {
      const date = `${anchor.month() + 1} 月 ${day} 日`;
      const base = n === 1 ? `每年 ${date}` : `每 ${n} 年的 ${date}`;
      return anchor.month() === 1 && day === 29 ? `${base}（平年記在 2 月 28 日）` : base;
    }
  }
}

/** 列表排序：還在進行的依下一次日期，已結束的排最後 */
export function compareRecurringRules(a: RecurringRule, b: RecurringRule): number {
  const endedA = isRecurringRuleEnded(a);
  const endedB = isRecurringRuleEnded(b);
  if (endedA !== endedB) return endedA ? 1 : -1;
  if (a.nextDate !== b.nextDate) return a.nextDate < b.nextDate ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 規則 → 記帳表單要編輯的「交易」：id 用規則 id、日期用下一次的日期 */
export function transactionFromRule(rule: RecurringRule): Transaction {
  return { ...rule.template, id: rule.id, date: rule.nextDate, createdAt: 0, updatedAt: 0 };
}

export interface RecurrenceFields {
  frequency: RecurringFrequency;
  interval: number;
  /** 空值代表不結束 */
  endDate?: ISODate;
}

/**
 * 記帳表單存檔的交易 + 頻率欄位 → 規則。表單的日期就是下一次（新規則的第一次）。
 * 起算日：只改金額、分類這類欄位時沿用原本的起算日（31 日的規則在 2 月改金額，3 月仍回到 31 日）；
 * 改了日期、頻率或間隔就以新的日期重新起算。
 */
export function ruleFromSubmission(
  tx: Transaction,
  fields: RecurrenceFields,
  existing?: RecurringRule,
): RecurringRule {
  const template: RecurringRule["template"] = { ...tx };
  for (const key of [
    "id",
    "date",
    "createdAt",
    "updatedAt",
    "time",
    "feeForTransferId",
    "settlementForTransferId",
    "debtClearingId",
  ]) {
    delete (template as Record<string, unknown>)[key];
  }
  const keepAnchor =
    existing &&
    existing.nextDate === tx.date &&
    existing.frequency === fields.frequency &&
    existing.interval === fields.interval;
  const rule: RecurringRule = {
    id: tx.id,
    frequency: fields.frequency,
    interval: fields.interval,
    nextDate: tx.date,
    anchorDate: keepAnchor ? recurringAnchor(existing) : tx.date,
    template,
  };
  if (fields.endDate) rule.endDate = fields.endDate;
  return rule;
}
