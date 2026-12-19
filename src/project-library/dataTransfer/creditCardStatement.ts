/**
 * 信用卡帳單（A04）的規則：依結帳日切出帳單期間、算繳款日、本期應繳、已繳與未繳。
 * 畫面只負責排版；「一期卡費對帳無差額」用 creditCardStatement.test.ts 鎖住：
 * 期初欠款 + 本期消費 − 退款／收入 − 繳款 = 期末欠款，且等於結帳日當天的餘額（取負號）。
 *
 * 用語：
 * - 帳單以「結帳日所在的月份」命名，例如結帳日 5 日的「2026-03 帳單」= 2/6–3/5。
 * - 結帳日 29–31 遇到小月就以該月最後一天結帳（2 月 30 日結帳 → 2/28 或 2/29），
 *   下一期仍從這天的隔天開始，所以期間首尾相接、不重疊也不漏日。
 * - 繳款日大於結帳日：同月繳；小於或等於結帳日：隔月繳（例如 25 日結帳、10 日繳款 → 隔月 10 日）。
 *   繳款日同樣遇到小月就取月底（例如 28 日結帳、30 日繳款，2 月的繳款日會落在結帳日當天）。
 * - 信用卡餘額為負代表欠款（A03 算負債），這裡的「欠款」= −餘額，正數表示要繳。
 * - 延後入帳：交易有 postDate（晚於 date）時，帳單期別依 postDate 歸屬（statementDateOf），
 *   期初欠款也依它累計；交易日期、帳戶餘額不變，所以延後的交易在入帳前「期末欠款 ≠ 結帳日餘額」。
 */
import dayjs from "dayjs";
import type { Account, ID, ISODate, Transaction } from "../interface/ledger";
import { transactionDelta, transferInAmount } from "./balance";
import { addMonths, monthOf, type MonthKey } from "./dailyGroups";
import { compareTransactionsDesc, matchesTransactionQuery } from "./transactionQuery";

/** 帳單用的入帳日：延後入帳（postDate 晚於交易日期）就用 postDate，否則用交易日期 */
export function statementDateOf(tx: Pick<Transaction, "date" | "postDate">): ISODate {
  return tx.postDate !== undefined && tx.postDate > tx.date ? tx.postDate : tx.date;
}

export interface StatementPeriod {
  /** 帳單月份（結帳日所在的月份）YYYY-MM */
  month: MonthKey;
  /** 期間第一天（上一期結帳日的隔天），含 */
  start: ISODate;
  /** 結帳日，含 */
  end: ISODate;
  /** 繳款截止日；帳戶沒設繳款日時沒有 */
  dueDate?: ISODate;
}

/** 某月的第 day 天；超過該月天數就取月底（結帳日、繳款日 29–31 遇到小月） */
function clampedDate(month: MonthKey, day: number): ISODate {
  const first = dayjs(`${month}-01`);
  return first.date(Math.min(day, first.daysInMonth())).format("YYYY-MM-DD");
}

/** 帳單月份的結帳日 */
export function statementClosingDate(statementDay: number, month: MonthKey): ISODate {
  return clampedDate(month, statementDay);
}

/** 帳單月份的繳款截止日：繳款日大於結帳日同月繳，否則隔月繳 */
export function statementDueDate(statementDay: number, dueDay: number, month: MonthKey): ISODate {
  return clampedDate(dueDay > statementDay ? month : addMonths(month, 1), dueDay);
}

export function statementPeriod(
  billing: Pick<Account, "statementDay" | "dueDay"> & { statementDay: number },
  month: MonthKey,
): StatementPeriod {
  const { statementDay, dueDay } = billing;
  const previousEnd = statementClosingDate(statementDay, addMonths(month, -1));
  const period: StatementPeriod = {
    month,
    start: dayjs(previousEnd).add(1, "day").format("YYYY-MM-DD"),
    end: statementClosingDate(statementDay, month),
  };
  if (dueDay !== undefined) period.dueDate = statementDueDate(statementDay, dueDay, month);
  return period;
}

/** 某天的交易屬於哪一期帳單：不晚於當月結帳日就是當月，否則是下個月 */
export function statementMonthOf(statementDay: number, date: ISODate): MonthKey {
  const month = monthOf(date);
  return date <= statementClosingDate(statementDay, month) ? month : addMonths(month, 1);
}

/**
 * 可切換的帳單月份（新的在前）：從最早一筆交易那期到「今天那期」與最晚一筆交易那期中較晚者。
 * 沒有交易時只有今天那期。
 */
export function listStatementMonths(
  statementDay: number,
  transactions: readonly Pick<Transaction, "date" | "postDate">[],
  today: ISODate,
): MonthKey[] {
  let earliest = today;
  let latest = today;
  for (const tx of transactions) {
    const date = statementDateOf(tx);
    if (date < earliest) earliest = date;
    if (date > latest) latest = date;
  }
  const first = statementMonthOf(statementDay, earliest);
  const months: MonthKey[] = [];
  for (let m = statementMonthOf(statementDay, latest); m >= first; m = addMonths(m, -1)) {
    months.push(m);
  }
  return months;
}

export interface StatementFlows {
  /** 消費：本卡的支出 + 從本卡轉出（預借現金等） */
  charges: number;
  /** 退款／收入：記在本卡的收入 */
  credits: number;
  /** 繳款：從其他帳戶轉入本卡的轉帳 */
  payments: number;
}

/** 期間內（含頭含尾，依入帳日）的消費、退款、繳款；自己轉給自己不計 */
export function statementFlows(
  accountId: ID,
  transactions: readonly Transaction[],
  range: { start: ISODate; end: ISODate },
): StatementFlows {
  const flows: StatementFlows = { charges: 0, credits: 0, payments: 0 };
  for (const tx of transactions) {
    const date = statementDateOf(tx);
    if (date < range.start || date > range.end) continue;
    switch (tx.type) {
      case "expense":
        if (tx.accountId === accountId) flows.charges += tx.amount;
        break;
      case "income":
        if (tx.accountId === accountId) flows.credits += tx.amount;
        break;
      case "transfer": {
        if (tx.accountId === tx.toAccountId) break;
        if (tx.accountId === accountId) flows.charges += tx.amount;
        if (tx.toAccountId === accountId) flows.payments += transferInAmount(tx);
        break;
      }
    }
  }
  return flows;
}

export type StatementStatus =
  /** 還沒到結帳日，金額是目前累計 */
  | "open"
  /** 結帳時沒有欠款（或溢繳） */
  | "nothing-due"
  | "paid"
  /** 已過繳款日仍有未繳 */
  | "overdue"
  | "unpaid";

export interface CreditCardStatement extends StatementPeriod, StatementFlows {
  /** 期初欠款：上一期結帳日當天結束時的欠款（−餘額），可能為負（溢繳） */
  openingDebt: number;
  /** 期末欠款：結帳日當天結束時的欠款 = 期初 + 消費 − 退款 − 繳款 */
  closingDebt: number;
  /** 新增花費：本期消費 − 退款／收入 */
  newCharges: number;
  /** 上期欠款：期初欠款 − 本期內的繳款，也就是上一期沒繳完的部分（溢繳為負）。上期欠款 + 新增花費 = 期末欠款 */
  previousDebt: number;
  /** 本期應繳：期末欠款，溢繳時為 0 */
  amountDue: number;
  /**
   * 已繳：結帳日之後、下一期結帳日以前（含）從其他帳戶轉入本卡的金額。
   * 結帳日以前的繳款已經反映在期末欠款裡，不重複算。
   */
  paid: number;
  /** 未繳：應繳 − 已繳，不小於 0 */
  unpaid: number;
  status: StatementStatus;
}

/**
 * 一期帳單。transactions 可以是全部交易或 listTransactions({ accountId }) 的結果、順序不拘；
 * 金額都是本帳戶幣別（跨幣別繳款用轉入金額 toAmount）。today 由呼叫端傳入，測試才能固定日期。
 */
export function buildCreditCardStatement(
  account: Pick<Account, "id" | "initialBalance" | "dueDay"> & { statementDay: number },
  transactions: readonly Transaction[],
  month: MonthKey,
  today: ISODate,
): CreditCardStatement {
  const period = statementPeriod(account, month);
  let openingBalance = account.initialBalance;
  for (const tx of transactions) {
    if (statementDateOf(tx) < period.start) openingBalance += transactionDelta(tx, account.id);
  }
  const openingDebt = -openingBalance;
  const flows = statementFlows(account.id, transactions, period);
  const newCharges = flows.charges - flows.credits;
  const previousDebt = openingDebt - flows.payments;
  const closingDebt = previousDebt + newCharges;
  const amountDue = Math.max(0, closingDebt);

  const next = statementPeriod(account, addMonths(month, 1));
  const paid = statementFlows(account.id, transactions, next).payments;
  const unpaid = Math.max(0, amountDue - paid);

  let status: StatementStatus;
  if (today <= period.end) status = "open";
  else if (amountDue === 0) status = "nothing-due";
  else if (unpaid === 0) status = "paid";
  else if (period.dueDate !== undefined && today > period.dueDate) status = "overdue";
  else status = "unpaid";

  return {
    ...period,
    ...flows,
    openingDebt,
    closingDebt,
    newCharges,
    previousDebt,
    amountDue,
    paid,
    unpaid,
    status,
  };
}

/** 本期明細：與本卡有關、入帳日在期間內的交易，新的在前（與 listTransactions 相同順序） */
export function statementTransactions(
  accountId: ID,
  transactions: readonly Transaction[],
  range: { start: ISODate; end: ISODate },
): Transaction[] {
  return transactions
    .filter((tx) => {
      if (!matchesTransactionQuery(tx, { accountId })) return false;
      const date = statementDateOf(tx);
      return date >= range.start && date <= range.end;
    })
    .sort(compareTransactionsDesc);
}

/** 交易日期在期間內、但延後到之後期別入帳的交易（原期顯示「已延後」，不計入本期） */
export function deferredOutTransactions(
  accountId: ID,
  transactions: readonly Transaction[],
  range: { start: ISODate; end: ISODate },
): Transaction[] {
  return transactions
    .filter(
      (tx) =>
        matchesTransactionQuery(tx, { accountId }) &&
        tx.date >= range.start &&
        tx.date <= range.end &&
        statementDateOf(tx) > range.end,
    )
    .sort(compareTransactionsDesc);
}

/** 繳款紀錄：算進「已繳」的那些繳款，也就是下一期期間內從其他帳戶轉入本卡的轉帳，新的在前 */
export function statementPayments(
  account: Pick<Account, "id" | "dueDay"> & { statementDay: number },
  transactions: readonly Transaction[],
  month: MonthKey,
): Transaction[] {
  const next = statementPeriod(account, addMonths(month, 1));
  return statementTransactions(account.id, transactions, next).filter(
    (tx) => tx.type === "transfer" && tx.toAccountId === account.id && tx.accountId !== account.id,
  );
}

/** 繳款：從其他帳戶轉入本卡的轉帳 */
export function isCardPayment(accountId: ID, tx: Transaction): boolean {
  return tx.type === "transfer" && tx.toAccountId === accountId && tx.accountId !== accountId;
}

/**
 * 要對帳的交易：本期明細扣掉繳款。對帳是拿帳單上的消費、退款逐筆核對，
 * 繳款是自己從銀行轉進來的錢，不在對帳範圍（已繳金額另外看繳款紀錄）。
 */
export function reconcilableTransactions(
  accountId: ID,
  transactions: readonly Transaction[],
): Transaction[] {
  return transactions.filter((tx) => !isCardPayment(accountId, tx));
}

export interface StatementReconcileStats {
  /** 已對帳筆數／本期要對帳的筆數（不含繳款） */
  reconciledCount: number;
  totalCount: number;
  /** 已對帳、未對帳交易對欠款的影響（消費為正，退款為負）；兩者相加 = 新增花費 */
  reconciledAmount: number;
  unreconciledAmount: number;
}

/** 本期對帳統計；transactions 傳 statementTransactions 的結果，繳款不計 */
export function statementReconcileStats(
  accountId: ID,
  transactions: readonly Transaction[],
): StatementReconcileStats {
  const list = reconcilableTransactions(accountId, transactions);
  const stats: StatementReconcileStats = {
    reconciledCount: 0,
    totalCount: list.length,
    reconciledAmount: 0,
    unreconciledAmount: 0,
  };
  for (const tx of list) {
    const debt = -transactionDelta(tx, accountId);
    if (tx.reconciled === true) {
      stats.reconciledCount += 1;
      stats.reconciledAmount += debt;
    } else {
      stats.unreconciledAmount += debt;
    }
  }
  return stats;
}

/** 延後一期入帳：入帳日改成「目前入帳那期」的下一期第一天；可以連續延後 */
export function deferToNextStatement(
  tx: Transaction,
  statementDay: number,
  now: number,
): Transaction {
  const current = statementMonthOf(statementDay, statementDateOf(tx));
  const postDate = statementPeriod({ statementDay }, addMonths(current, 1)).start;
  return { ...tx, postDate, updatedAt: now };
}

/** 取消延後：刪掉 postDate，回到依交易日期入帳 */
export function cancelDeferral(tx: Transaction, now: number): Transaction {
  const next: Transaction = { ...tx, updatedAt: now };
  delete next.postDate;
  return next;
}

/**
 * 預設顯示哪一期：最近一期已結帳的帳單（通常就是要繳的那期）；
 * 還沒有任何已結帳的期別（例如今天才開始用）就顯示今天那期。
 */
export function defaultStatementMonth(
  statementDay: number,
  months: readonly MonthKey[],
  today: ISODate,
): MonthKey | undefined {
  const current = statementMonthOf(statementDay, today);
  const lastClosed = addMonths(current, -1);
  return months.find((m) => m <= lastClosed) ?? months.find((m) => m <= current) ?? months.at(-1);
}
