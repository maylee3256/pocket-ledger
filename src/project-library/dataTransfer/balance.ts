/**
 * 帳戶餘額的純函式。
 * 餘額不另外存，一律由「初始餘額 + 交易加總」算出，避免存的值與交易對不上。
 * 金額都是整數最小單位（見 money.ts），只做整數加減，不會有浮點誤差。
 */
import type { Account, ID, ISODate, Transaction } from "../interface/ledger";

export interface BalanceOptions {
  /** 只計入這一天（含）以前的交易；ISO 日期字串可直接比大小 */
  asOf?: ISODate;
}

/**
 * 單筆交易對某帳戶餘額的影響。
 * 轉帳兩邊各記一筆：轉出帳戶減、轉入帳戶加；同一帳戶自轉兩者抵銷為 0。
 * 跨幣別轉帳（T13）轉入帳戶加的是 toAmount（轉入帳戶幣別），沒有 toAmount 就是同幣別、加 amount。
 */
export function transferInAmount(tx: Pick<Transaction, "amount" | "toAmount">): number {
  return tx.toAmount ?? tx.amount;
}

export function transactionDelta(tx: Transaction, accountId: ID): number {
  switch (tx.type) {
    case "income":
      return tx.accountId === accountId ? tx.amount : 0;
    case "expense":
      return tx.accountId === accountId ? -tx.amount : 0;
    case "transfer": {
      let delta = 0;
      if (tx.accountId === accountId) delta -= tx.amount;
      if (tx.toAccountId === accountId) delta += transferInAmount(tx);
      return delta;
    }
  }
}

function isIncluded(tx: Transaction, options: BalanceOptions): boolean {
  return options.asOf === undefined || tx.date <= options.asOf;
}

/** 單一帳戶的餘額；給 asOf 就是「截至該日」的餘額（例如月底餘額） */
export function accountBalance(
  account: Pick<Account, "id" | "initialBalance">,
  transactions: readonly Transaction[],
  options: BalanceOptions = {},
): number {
  let balance = account.initialBalance;
  for (const tx of transactions) {
    if (isIncluded(tx, options)) balance += transactionDelta(tx, account.id);
  }
  return balance;
}

/**
 * 多個帳戶一次算完，只掃一次交易，給帳戶頁、淨資產這類要列出全部帳戶的地方用。
 * 不在 accounts 裡的帳戶（例如已刪除）其交易會被忽略。
 */
export function accountBalances(
  accounts: readonly Pick<Account, "id" | "initialBalance">[],
  transactions: readonly Transaction[],
  options: BalanceOptions = {},
): Map<ID, number> {
  const balances = new Map<ID, number>();
  for (const account of accounts) balances.set(account.id, account.initialBalance);

  const add = (accountId: ID | undefined, delta: number) => {
    if (accountId === undefined) return;
    const current = balances.get(accountId);
    if (current !== undefined) balances.set(accountId, current + delta);
  };

  for (const tx of transactions) {
    if (!isIncluded(tx, options)) continue;
    switch (tx.type) {
      case "income":
        add(tx.accountId, tx.amount);
        break;
      case "expense":
        add(tx.accountId, -tx.amount);
        break;
      case "transfer":
        add(tx.accountId, -tx.amount);
        add(tx.toAccountId, transferInAmount(tx));
        break;
    }
  }
  return balances;
}
