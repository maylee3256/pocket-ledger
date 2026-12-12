import type {
  Account,
  Budget,
  LedgerBackup,
  RecurringRule,
  Transaction,
} from "../interface/ledger";

/**
 * 寫入資料庫前的金額檢查。金額一律存整數最小單位（見 money.ts），
 * 在資料來源入口擋下浮點數，錯誤才不會默默累積進帳目。
 */

export class LedgerIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerIntegrityError";
  }
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new LedgerIntegrityError(`${label} 必須是整數最小單位，收到 ${value}`);
  }
}

/** 24 小時制 HH:mm；排序直接比字串，所以一定要補零（"9:05" 不合法） */
export function isValidTimeOfDay(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** 交易金額：正整數，方向由 type 決定；有 time（T05）時必須是 HH:mm，同日排序才會正確 */
export function assertValidTransaction(tx: Pick<Transaction, "id" | "amount" | "time">): void {
  assertSafeInteger(tx.amount, `交易 ${tx.id} 的金額`);
  if (tx.amount <= 0) throw new LedgerIntegrityError(`交易 ${tx.id} 的金額必須大於 0`);
  if (tx.time !== undefined && !isValidTimeOfDay(tx.time)) {
    throw new LedgerIntegrityError(`交易 ${tx.id} 的時間必須是 HH:mm，收到 ${tx.time}`);
  }
}

/** 初始餘額可為負（例如信用卡帶著欠款開始記） */
export function assertValidAccount(account: Account): void {
  assertSafeInteger(account.initialBalance, `帳戶 ${account.id} 的初始餘額`);
}

function assertValidBudget(budget: Budget): void {
  assertSafeInteger(budget.limit, `預算 ${budget.id} 的上限`);
}

function assertValidRecurring(rule: RecurringRule): void {
  assertValidTransaction({ id: `週期 ${rule.id}`, amount: rule.template.amount });
}

/** 還原前整份檢查，任何一筆有問題就整份拒絕，避免還原到一半 */
export function assertValidBackup(backup: LedgerBackup): void {
  backup.accounts.forEach(assertValidAccount);
  backup.transactions.forEach(assertValidTransaction);
  backup.budgets.forEach(assertValidBudget);
  backup.recurring.forEach(assertValidRecurring);
}
