import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { canCopyTransaction, copyPrefill } from "./transactionCopy";
import { draftFromPrefill } from "./transactionPrefill";
import { transactionFromDraft } from "./transactions";

const account = (id: string): Account => ({
  id,
  name: id,
  type: "cash",
  currency: "TWD",
  initialBalance: 0,
  archived: false,
  sortOrder: id === "cash" ? 0 : 1,
});
const accounts = [account("cash"), account("bank")];
const categories: Category[] = [
  { id: "food", name: "餐飲", kind: "expense", archived: false, sortOrder: 0 },
  { id: "fee", name: "手續費", kind: "expense", archived: false, sortOrder: 1 },
];
const now = new Date(2026, 11, 13, 8, 5);

const lunch: Transaction = {
  id: "lunch",
  type: "expense",
  amount: 120,
  accountId: "bank",
  categoryId: "food",
  note: "便當",
  date: "2026-11-02",
  time: "12:10",
  reconciled: true,
  importKey: "moze:1",
  installment: { groupId: "g", index: 2, count: 6 },
  createdAt: 1,
  updatedAt: 2,
};
const transfer: Transaction = {
  id: "x",
  type: "transfer",
  amount: 1000,
  accountId: "cash",
  toAccountId: "bank",
  date: "2026-11-01",
  createdAt: 1,
  updatedAt: 1,
};
const fee: Transaction = {
  id: "x-fee",
  type: "expense",
  amount: 15,
  accountId: "cash",
  categoryId: "fee",
  feeForTransferId: "x",
  date: "2026-11-01",
  createdAt: 1,
  updatedAt: 1,
};
const refund: Transaction = {
  id: "r",
  type: "income",
  amount: 50,
  accountId: "bank",
  categoryId: "food",
  refundOfId: "lunch",
  date: "2026-11-03",
  createdAt: 3,
  updatedAt: 3,
};
const all = [lunch, transfer, fee, refund];

/** 模擬 TransactionForm 新增：newBase 是新的 id 與建立時間 */
function saveCopy(tx: Transaction) {
  const draft = draftFromPrefill(copyPrefill(tx, all)!, accounts, categories, { now });
  return transactionFromDraft(draft, {
    accounts,
    categories,
    base: { id: "copy", createdAt: 1000 },
    now: 1000,
  });
}

describe("T10 複製一筆", () => {
  it("新交易的 id 與建立時間是新的，日期今天；內容相同，分期、對帳、匯入指紋不帶", () => {
    const { transaction } = saveCopy(lunch);
    expect(transaction).toEqual({
      id: "copy",
      type: "expense",
      amount: 120,
      accountId: "bank",
      categoryId: "food",
      note: "便當",
      date: "2026-12-13",
      time: "08:05",
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(transaction!.id).not.toBe(lunch.id);
    expect(transaction!.createdAt).not.toBe(lunch.createdAt);
  });

  it("轉帳的手續費一起複製成新的一筆，指向新的轉帳", () => {
    const { transaction, fee: newFee } = saveCopy(transfer);
    expect(transaction).toMatchObject({ id: "copy", amount: 1000, toAccountId: "bank" });
    expect(newFee).toMatchObject({
      id: "copy-fee",
      amount: 15,
      categoryId: "fee",
      feeForTransferId: "copy",
      date: "2026-12-13",
      createdAt: 1000,
    });
  });

  it("退款不提供複製；有退款的支出照常複製，但不帶退款", () => {
    expect(canCopyTransaction(refund)).toBe(false);
    expect(copyPrefill(refund, all)).toBeUndefined();
    expect(canCopyTransaction(lunch)).toBe(true);
    expect(saveCopy(lunch).transaction).not.toHaveProperty("refundOfId");
  });
});
