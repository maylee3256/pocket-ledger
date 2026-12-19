/**
 * 信用卡自動扣繳（Account.autopay）的規則：到繳款日自動記一筆「扣款帳戶 → 本卡」的繳款轉帳。
 * 兩種資料來源的 runCardAutopay 與首頁提醒共用，數字驗證在 cardAutopay.test.ts。
 *
 * - 只處理「最近一期已到繳款日」的帳單（繳款日 ≤ 今天）；很久沒開 App 時，較早的期別不補。
 * - 金額 = 該期未繳（應繳 − 已繳，buildCreditCardStatement）；已手動繳清或結帳後無需繳款就不產生，
 *   只把 lastMonth 推進到這期。
 * - 該期還有消費、退款沒勾「已對帳」時不繳、不推進 lastMonth，由首頁提醒；對完帳後下一次執行就繳。
 * - 繳款日早於開啟自動扣繳那天（since）的帳單不處理。
 * - 扣款帳戶被封存、刪除或幣別不同時不繳，同樣提醒。
 *
 * ## 不重複
 * 產生的轉帳 id 由「卡 id + 帳單月份」決定（autopayTransactionId），資料來源寫入前略過已存在的 id；
 * 寫入交易與推進 lastMonth 在同一個資料庫交易內。推進後同一期不再處理，使用者刪掉那筆繳款也不會被補回來。
 */
import type { Account, ID, ISODate, Transaction } from "../interface/ledger";
import { isRegularAccount } from "./accounts";
import {
  buildCreditCardStatement,
  statementMonthOf,
  statementPeriod,
  statementReconcileStats,
  statementTransactions,
} from "./creditCardStatement";
import { addMonths, type MonthKey } from "./dailyGroups";

export const AUTOPAY_NOTE = "自動扣繳";

/** 設定了自動扣繳、而且條件齊全（信用卡、未封存、有結帳日與繳款日）的帳戶 */
export type AutopayCard = Account & {
  autopay: NonNullable<Account["autopay"]>;
  statementDay: number;
  dueDay: number;
};

export function hasActiveAutopay(account: Account): account is AutopayCard {
  return (
    account.type === "credit" &&
    !account.archived &&
    account.autopay !== undefined &&
    account.statementDay !== undefined &&
    account.dueDay !== undefined
  );
}

/** 同一期自動繳款的固定 id */
export function autopayTransactionId(cardId: ID, month: MonthKey): ID {
  return `autopay-${cardId}-${month}`;
}

/** 最近一期繳款日 ≤ today 的帳單月份（繳款日在結帳當月或隔月，往前找兩三期就會遇到） */
export function latestDueStatementMonth(
  billing: { statementDay: number; dueDay: number },
  today: ISODate,
): MonthKey {
  let month = statementMonthOf(billing.statementDay, today);
  for (;;) {
    const { dueDate } = statementPeriod(billing, month);
    if (dueDate !== undefined && dueDate <= today) return month;
    month = addMonths(month, -1);
  }
}

/** 扣款帳戶可以用來自動繳款：存在、一般帳戶、不是信用卡、未封存、跟卡同幣別 */
export function isValidAutopaySource(
  card: Pick<Account, "id" | "currency">,
  from: Account | undefined,
): from is Account {
  return (
    from !== undefined &&
    from.id !== card.id &&
    isRegularAccount(from) &&
    from.type !== "credit" &&
    !from.archived &&
    from.currency === card.currency
  );
}

export type AutopayEvaluation =
  /** 不用處理：沒設定、這期已處理過、或繳款日早於開啟那天 */
  | { kind: "skip" }
  /** 已繳清或無需繳款：只推進 lastMonth */
  | { kind: "nothing-due"; month: MonthKey }
  /** 還沒對帳完：不繳，提醒 */
  | {
      kind: "needs-reconcile";
      month: MonthKey;
      dueDate: ISODate;
      unpaid: number;
      unreconciledCount: number;
    }
  /** 扣款帳戶失效（封存、刪除、幣別不同）：不繳，提醒 */
  | { kind: "invalid-source"; month: MonthKey; dueDate: ISODate; unpaid: number }
  | { kind: "pay"; month: MonthKey; transaction: Transaction };

/**
 * 一張卡現在該怎麼處理。transactions 至少要包含跟這張卡有關的交易（可以是全部交易），
 * accountsById 用來檢查扣款帳戶。now 是產生的轉帳的 createdAt／updatedAt。
 */
export function evaluateAutopay(
  card: Account,
  accountsById: ReadonlyMap<ID, Account>,
  transactions: readonly Transaction[],
  today: ISODate,
  now: number,
): AutopayEvaluation {
  if (!hasActiveAutopay(card)) return { kind: "skip" };
  const { autopay } = card;
  const month = latestDueStatementMonth(card, today);
  if (autopay.lastMonth !== undefined && month <= autopay.lastMonth) return { kind: "skip" };
  const statement = buildCreditCardStatement(card, transactions, month, today);
  const dueDate = statement.dueDate!;
  if (dueDate < autopay.since) return { kind: "skip" };
  if (statement.unpaid === 0) return { kind: "nothing-due", month };

  const stats = statementReconcileStats(
    card.id,
    statementTransactions(card.id, transactions, statement),
  );
  if (stats.reconciledCount < stats.totalCount) {
    return {
      kind: "needs-reconcile",
      month,
      dueDate,
      unpaid: statement.unpaid,
      unreconciledCount: stats.totalCount - stats.reconciledCount,
    };
  }
  if (!isValidAutopaySource(card, accountsById.get(autopay.fromAccountId))) {
    return { kind: "invalid-source", month, dueDate, unpaid: statement.unpaid };
  }
  return {
    kind: "pay",
    month,
    transaction: {
      id: autopayTransactionId(card.id, month),
      type: "transfer",
      amount: statement.unpaid,
      accountId: autopay.fromAccountId,
      toAccountId: card.id,
      date: dueDate,
      note: AUTOPAY_NOTE,
      createdAt: now,
      updatedAt: now,
    },
  };
}

export interface AutopayRunPlan {
  /** 要新增的繳款轉帳（資料來源寫入前仍要略過已存在的 id） */
  transactions: Transaction[];
  /** lastMonth 推進了的帳戶 */
  accounts: Account[];
}

/** 所有設了自動扣繳的卡一起算；transactions 至少要包含跟這些卡有關的交易 */
export function planAutopayRun(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
  today: ISODate,
  now: number,
): AutopayRunPlan {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const plan: AutopayRunPlan = { transactions: [], accounts: [] };
  for (const card of accounts.filter(hasActiveAutopay)) {
    const result = evaluateAutopay(card, accountsById, transactions, today, now);
    if (result.kind !== "pay" && result.kind !== "nothing-due") continue;
    if (result.kind === "pay") plan.transactions.push(result.transaction);
    plan.accounts.push({ ...card, autopay: { ...card.autopay, lastMonth: result.month } });
  }
  return plan;
}

export interface AutopayReminder {
  card: Account;
  evaluation: Extract<AutopayEvaluation, { kind: "needs-reconcile" | "invalid-source" }>;
}

/** 首頁提醒：還沒對帳完、或扣款帳戶失效而沒有自動繳款的卡 */
export function autopayReminders(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
  today: ISODate,
): AutopayReminder[] {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const reminders: AutopayReminder[] = [];
  for (const card of accounts.filter(hasActiveAutopay)) {
    const evaluation = evaluateAutopay(card, accountsById, transactions, today, 0);
    if (evaluation.kind === "needs-reconcile" || evaluation.kind === "invalid-source") {
      reminders.push({ card, evaluation });
    }
  }
  return reminders;
}
