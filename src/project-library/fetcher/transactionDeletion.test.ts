import { beforeEach, describe, expect, it } from "vitest";
import { accountBalances } from "../dataTransfer/balance";
import { buildMonthlyLedger, monthRange } from "../dataTransfer/dailyGroups";
import type { Account, Category, Transaction } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";
import { createMemorySource } from "./memorySource";
import { deleteTransactionWithFee, restoreDeletedTransactions } from "./transactionDeletion";

/**
 * L04 完成條件「刪除後餘額即時更新」：刪除／復原後重新查詢（等同畫面收到 notifyChanged 後重查），
 * 帳戶餘額與本月收支要跟著變；復原要回到刪除前的原值，交易原封不動。
 */

const account = (id: string, initialBalance: number): Account => ({
  id,
  name: id,
  type: "cash",
  currency: "TWD",
  initialBalance,
  archived: false,
  sortOrder: 0,
});

const category = (id: string, kind: Category["kind"]): Category => ({
  id,
  name: id,
  kind,
  archived: false,
  sortOrder: 0,
});

const tx = (overrides: Partial<Transaction>): Transaction => ({
  id: "t",
  type: "expense",
  amount: 100,
  accountId: "cash",
  categoryId: "food",
  date: "2026-12-05",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
  ...overrides,
});

const lunch = tx({ id: "lunch", amount: 120, time: "12:30", note: "便當" });
const salary = tx({ id: "salary", type: "income", amount: 50_000, categoryId: "pay" });
const transfer = tx({
  id: "x1",
  type: "transfer",
  amount: 3000,
  accountId: "bank",
  toAccountId: "cash",
  categoryId: undefined,
});
const fee = tx({
  id: "x1-fee",
  amount: 15,
  accountId: "bank",
  categoryId: "fee",
  note: "轉帳手續費",
  feeForTransferId: "x1",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_900_000,
});

const MONTH = "2026-12";

async function snapshot(source: LedgerSource) {
  const [accounts, all, monthTxs] = await Promise.all([
    source.listAccounts(),
    source.listTransactions(),
    source.listTransactions(monthRange(MONTH)),
  ]);
  return {
    balances: Object.fromEntries(accountBalances(accounts, all)),
    summary: buildMonthlyLedger(monthTxs, accounts, "TWD").summary,
    transactions: all,
  };
}

describe("刪除交易與復原（L04）", () => {
  let source: LedgerSource;

  beforeEach(async () => {
    source = createMemorySource();
    await source.saveAccount(account("cash", 1000));
    await source.saveAccount(account("bank", 10_000));
    for (const c of [category("food", "expense"), category("fee", "expense")]) {
      await source.saveCategory(c);
    }
    await source.saveCategory(category("pay", "income"));
    await source.saveTransactions([lunch, salary, transfer, fee]);
  });

  it("刪除支出：帳戶餘額與月支出跟著變；復原回到原值，交易原封不動", async () => {
    const before = await snapshot(source);
    expect(before.balances).toEqual({ cash: 1000 - 120 + 50_000 + 3000, bank: 10_000 - 3015 });
    expect(before.summary).toEqual({ income: 50_000, expense: 135, net: 50_000 - 135 });

    const deleted = await deleteTransactionWithFee(source, "lunch");
    expect(deleted?.transactions).toEqual([lunch]);
    const after = await snapshot(source);
    expect(after.balances.cash).toBe(before.balances.cash + 120);
    expect(after.balances.bank).toBe(before.balances.bank);
    expect(after.summary).toEqual({ income: 50_000, expense: 15, net: 50_000 - 15 });

    await restoreDeletedTransactions(source, deleted!);
    const restored = await snapshot(source);
    expect(restored).toEqual(before);
    // id、createdAt、updatedAt、time、note 都保留
    expect(restored.transactions.find((t) => t.id === "lunch")).toEqual(lunch);
  });

  it("刪除收入：月收入與餘額跟著變", async () => {
    const before = await snapshot(source);
    await deleteTransactionWithFee(source, "salary");
    const after = await snapshot(source);
    expect(after.balances.cash).toBe(before.balances.cash - 50_000);
    expect(after.summary.income).toBe(0);
  });

  it("刪除轉帳：手續費一併刪除；復原時一併還原", async () => {
    const before = await snapshot(source);

    const deleted = await deleteTransactionWithFee(source, "x1");
    expect(deleted?.transactions.map((t) => t.id)).toEqual(["x1", "x1-fee"]);
    const after = await snapshot(source);
    expect(after.transactions.map((t) => t.id).sort()).toEqual(["lunch", "salary"]);
    // 轉出帳戶退回轉帳金額 + 手續費，轉入帳戶扣回轉帳金額
    expect(after.balances).toEqual({
      cash: before.balances.cash - 3000,
      bank: before.balances.bank + 3015,
    });
    // 手續費是支出，刪掉後月支出少 15；轉帳本身不計入收支
    expect(after.summary.expense).toBe(before.summary.expense - 15);

    await restoreDeletedTransactions(source, deleted!);
    const restored = await snapshot(source);
    expect(restored).toEqual(before);
    expect(restored.transactions.find((t) => t.id === "x1-fee")).toEqual(fee);
    expect(restored.transactions.find((t) => t.id === "x1")).toEqual(transfer);
  });

  it("單獨刪手續費：只少那筆支出，轉帳保留", async () => {
    const before = await snapshot(source);
    await deleteTransactionWithFee(source, "x1-fee");
    const after = await snapshot(source);
    expect(after.transactions.some((t) => t.id === "x1")).toBe(true);
    expect(after.balances.bank).toBe(before.balances.bank + 15);
    expect(after.summary.expense).toBe(before.summary.expense - 15);
  });

  it("留下的是資料庫裡的最新版本，不是呼叫端手上的舊資料", async () => {
    const edited = { ...lunch, amount: 200, updatedAt: lunch.updatedAt + 1 };
    await source.saveTransaction(edited);
    const deleted = await deleteTransactionWithFee(source, "lunch");
    expect(deleted?.transactions).toEqual([edited]);
  });

  it("交易已不存在：不寫入、回 undefined", async () => {
    const before = await snapshot(source);
    expect(await deleteTransactionWithFee(source, "missing")).toBeUndefined();
    expect(await snapshot(source)).toEqual(before);
  });
});
