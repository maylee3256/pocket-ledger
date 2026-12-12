/**
 * 帳戶明細（A06）的規則：單一帳戶的交易、每筆對餘額的影響、每筆之後的累計餘額、按月分段。
 * 畫面只負責排版；「每筆後的累計餘額正確」用 accountLedger.test.ts 鎖住。
 *
 * 排序一律重用 transactionQuery.ts 的 compareTransactionsDesc（listTransactions 也用它），
 * 正序就是把它反過來，不另外寫一套規則：同日有無時間、createdAt、id 的先後才會與列表一致。
 */
import type { Account, ID, Transaction } from "../interface/ledger";
import { transactionDelta } from "./balance";
import { monthOf, type MonthKey } from "./dailyGroups";
import { compareTransactionsDesc, matchesTransactionQuery } from "./transactionQuery";

export interface AccountLedgerEntry {
  tx: Transaction;
  /** 這筆對本帳戶餘額的影響：收入、轉入為正；支出、轉出為負；自己轉給自己為 0 */
  delta: number;
  /** 這筆之後的累計餘額（初始餘額 + 時間上不晚於這筆的所有 delta） */
  balanceAfter: number;
}

export interface AccountLedger {
  /** 顯示順序：新的在前（與 listTransactions 相同） */
  entries: AccountLedgerEntry[];
  /** tx.id → 該筆的 delta 與之後的餘額，給列表逐列查 */
  byId: Map<ID, AccountLedgerEntry>;
  /** 全部交易之後的餘額，等於 accountBalance(account, transactions) */
  finalBalance: number;
}

/**
 * 依時間正序從初始餘額累加，再以顯示順序（遞減）輸出。
 * transactions 可以是全部交易或 listTransactions({ accountId }) 的結果、順序不拘；
 * 這裡會先篩出與本帳戶有關的交易（轉入的轉帳也算），再自行排序。
 * 自轉（轉出、轉入都是本帳戶）仍列出，delta 為 0，餘額不變。
 */
export function buildAccountLedger(
  account: Pick<Account, "id" | "initialBalance">,
  transactions: readonly Transaction[],
): AccountLedger {
  const ascending = transactions
    .filter((tx) => matchesTransactionQuery(tx, { accountId: account.id }))
    .sort((a, b) => compareTransactionsDesc(b, a));

  let balance = account.initialBalance;
  const chronological: AccountLedgerEntry[] = ascending.map((tx) => {
    const delta = transactionDelta(tx, account.id);
    balance += delta;
    return { tx, delta, balanceAfter: balance };
  });

  return {
    entries: chronological.reverse(),
    byId: new Map(chronological.map((e) => [e.tx.id, e])),
    finalBalance: balance,
  };
}

export interface AccountLedgerMonth {
  month: MonthKey;
  /** 顯示順序（新的在前） */
  entries: AccountLedgerEntry[];
  /** 本月流入（收入＋轉入）與流出（支出＋轉出，正數）；自轉不計 */
  inflow: number;
  outflow: number;
  /** 本月最後一筆之後的餘額，也就是月底（截至本月最後一筆）的餘額 */
  closingBalance: number;
}

/**
 * 按月分段。輸入須是 buildAccountLedger 的 entries（已依顯示順序排好），
 * 這裡只做一次線性掃描，月份也依遞減輸出。
 */
export function groupAccountLedgerByMonth(
  entries: readonly AccountLedgerEntry[],
): AccountLedgerMonth[] {
  const months: AccountLedgerMonth[] = [];
  for (const entry of entries) {
    const month = monthOf(entry.tx.date);
    let current = months.at(-1);
    if (current?.month !== month) {
      // 顯示順序下每月第一筆就是該月最新的一筆，它之後的餘額即月底餘額
      current = { month, entries: [], inflow: 0, outflow: 0, closingBalance: entry.balanceAfter };
      months.push(current);
    }
    current.entries.push(entry);
    if (entry.delta > 0) current.inflow += entry.delta;
    else current.outflow -= entry.delta;
  }
  return months;
}

/**
 * A05 已核對餘額：初始餘額 + 只有已勾選（reconciled === true）交易對本帳戶的影響。
 * 轉帳兩邊各用自己的 delta（轉出 -amount、轉入 +toAmount ?? amount，單位是各帳戶自己的幣別），
 * 手續費是一般支出，要單獨勾選。transactions 可含其他帳戶的交易，無關的 delta 為 0。
 */
export function reconciledBalance(
  account: Pick<Account, "id" | "initialBalance">,
  transactions: readonly Transaction[],
): number {
  let balance = account.initialBalance;
  for (const tx of transactions) {
    if (tx.reconciled === true) balance += transactionDelta(tx, account.id);
  }
  return balance;
}

/** 回傳切換「已核對」後的交易；取消時刪掉欄位而不是存 false */
export function toggleReconciled(tx: Transaction, now: number): Transaction {
  const next: Transaction = { ...tx, updatedAt: now };
  if (tx.reconciled === true) delete next.reconciled;
  else next.reconciled = true;
  return next;
}
