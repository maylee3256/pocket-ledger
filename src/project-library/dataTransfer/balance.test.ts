import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { accountBalance, accountBalances, transactionDelta } from "./balance";
import { sumIncomeExpense, transactionFromDraft } from "./transactions";

function account(id: string, initialBalance = 0): Account {
  return {
    id,
    name: id,
    type: "bank",
    currency: "TWD",
    initialBalance,
    archived: false,
    sortOrder: 0,
  };
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "accountId" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${seq}`, createdAt: 0, updatedAt: 0, ...fields };
}

const cash = account("cash", 1000);
const bank = account("bank", 50000);

describe("transactionDelta", () => {
  it("收入加、支出減，與其他帳戶無關", () => {
    const income = tx({ type: "income", amount: 300, accountId: "cash", date: "2026-01-05" });
    const expense = tx({ type: "expense", amount: 120, accountId: "cash", date: "2026-01-05" });
    expect(transactionDelta(income, "cash")).toBe(300);
    expect(transactionDelta(expense, "cash")).toBe(-120);
    expect(transactionDelta(income, "bank")).toBe(0);
  });

  it("轉帳：轉出帳戶減、轉入帳戶加", () => {
    const t = tx({
      type: "transfer",
      amount: 2000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-01-05",
    });
    expect(transactionDelta(t, "bank")).toBe(-2000);
    expect(transactionDelta(t, "cash")).toBe(2000);
    expect(transactionDelta(t, "other")).toBe(0);
  });

  it("同帳戶自轉互相抵銷", () => {
    const t = tx({
      type: "transfer",
      amount: 500,
      accountId: "cash",
      toAccountId: "cash",
      date: "2026-01-05",
    });
    expect(transactionDelta(t, "cash")).toBe(0);
  });
});

describe("accountBalance", () => {
  it("沒有交易時等於初始餘額", () => {
    expect(accountBalance(cash, [])).toBe(1000);
  });

  it("初始餘額 + 收入 - 支出", () => {
    const txs = [
      tx({ type: "income", amount: 300, accountId: "cash", date: "2026-01-05" }),
      tx({ type: "expense", amount: 120, accountId: "cash", date: "2026-01-06" }),
      tx({ type: "expense", amount: 80, accountId: "bank", date: "2026-01-06" }),
    ];
    expect(accountBalance(cash, txs)).toBe(1000 + 300 - 120);
  });

  it("支出可讓餘額變負（例如信用卡）", () => {
    const card = account("card", 0);
    const txs = [tx({ type: "expense", amount: 1500, accountId: "card", date: "2026-01-06" })];
    expect(accountBalance(card, txs)).toBe(-1500);
  });

  it("轉帳兩邊各記一筆，總額不變", () => {
    const txs = [
      tx({
        type: "transfer",
        amount: 2000,
        accountId: "bank",
        toAccountId: "cash",
        date: "2026-01-10",
      }),
    ];
    const from = accountBalance(bank, txs);
    const to = accountBalance(cash, txs);
    expect(from).toBe(48000);
    expect(to).toBe(3000);
    expect(from + to).toBe(bank.initialBalance + cash.initialBalance);
  });

  describe("跨月：截至某日", () => {
    const txs = [
      tx({ type: "income", amount: 30000, accountId: "bank", date: "2026-01-05" }),
      tx({ type: "expense", amount: 1200, accountId: "bank", date: "2026-01-31" }),
      tx({
        type: "transfer",
        amount: 5000,
        accountId: "bank",
        toAccountId: "cash",
        date: "2026-02-01",
      }),
      tx({ type: "expense", amount: 800, accountId: "bank", date: "2026-02-28" }),
      tx({ type: "income", amount: 100, accountId: "bank", date: "2026-03-01" }),
    ];

    it("月底當天的交易計入（含當日）", () => {
      expect(accountBalance(bank, txs, { asOf: "2026-01-31" })).toBe(50000 + 30000 - 1200);
    });

    it("下個月的交易不計入前一個月底", () => {
      expect(accountBalance(cash, txs, { asOf: "2026-01-31" })).toBe(1000);
      expect(accountBalance(cash, txs, { asOf: "2026-02-01" })).toBe(6000);
    });

    it("二月底餘額累計一、二月", () => {
      expect(accountBalance(bank, txs, { asOf: "2026-02-28" })).toBe(
        50000 + 30000 - 1200 - 5000 - 800,
      );
    });

    it("截至日在所有交易之前等於初始餘額", () => {
      expect(accountBalance(bank, txs, { asOf: "2025-12-31" })).toBe(50000);
    });

    it("不給截至日就計入全部交易", () => {
      expect(accountBalance(bank, txs)).toBe(50000 + 30000 - 1200 - 5000 - 800 + 100);
    });

    it("跨年也以日期字串正確比較", () => {
      const yearTxs = [
        tx({ type: "expense", amount: 10, accountId: "cash", date: "2025-12-31" }),
        tx({ type: "expense", amount: 20, accountId: "cash", date: "2026-01-01" }),
      ];
      expect(accountBalance(cash, yearTxs, { asOf: "2025-12-31" })).toBe(990);
    });
  });
});

describe("accountBalances", () => {
  const txs = [
    tx({ type: "income", amount: 30000, accountId: "bank", date: "2026-01-05" }),
    tx({ type: "expense", amount: 150, accountId: "cash", date: "2026-01-20" }),
    tx({
      type: "transfer",
      amount: 5000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-02-01",
    }),
    tx({ type: "expense", amount: 99, accountId: "deleted", date: "2026-02-02" }),
  ];

  it("與逐一呼叫 accountBalance 結果一致", () => {
    const result = accountBalances([cash, bank], txs);
    expect(result.get("cash")).toBe(accountBalance(cash, txs));
    expect(result.get("bank")).toBe(accountBalance(bank, txs));
  });

  it("支援截至日", () => {
    const result = accountBalances([cash, bank], txs, { asOf: "2026-01-31" });
    expect(result.get("cash")).toBe(850);
    expect(result.get("bank")).toBe(80000);
  });

  it("只回傳傳入的帳戶，忽略不明帳戶的交易", () => {
    const result = accountBalances([cash, bank], txs);
    expect([...result.keys()]).toEqual(["cash", "bank"]);
    expect(result.has("deleted")).toBe(false);
  });

  it("轉入帳戶不在清單時，轉出帳戶仍照常扣款", () => {
    const result = accountBalances([bank], txs);
    expect(result.get("bank")).toBe(50000 + 30000 - 5000);
  });
});

describe("T03 轉帳手續費", () => {
  // 走跟表單一樣的路：草稿 → transactionFromDraft 產生轉帳 + 手續費支出
  const from = account("bank", 50000);
  const to = account("cash", 1000);
  const feeCategory: Category = {
    id: "fee",
    name: "手續費",
    kind: "expense",
    archived: false,
    sortOrder: 0,
  };
  const result = transactionFromDraft(
    {
      type: "transfer",
      amountInput: "3000",
      accountId: "bank",
      toAccountId: "cash",
      categoryId: "",
      date: "2026-12-12",
      time: "",
      note: "",
      feeInput: "15",
      feeCategoryId: "fee",
      rateInput: "",
      toAmountInput: "",
    },
    { accounts: [from, to], categories: [feeCategory], base: { id: "x", createdAt: 1 }, now: 1 },
  );
  const txs = [result.transaction!, result.fee!];

  it("轉出帳戶 = 減去轉帳金額 + 手續費；轉入帳戶 = 加上轉帳金額", () => {
    expect(accountBalance(from, txs)).toBe(50000 - 3000 - 15);
    expect(accountBalance(to, txs)).toBe(1000 + 3000);
    const balances = accountBalances([from, to], txs);
    expect(balances.get("bank")).toBe(46985);
    expect(balances.get("cash")).toBe(4000);
  });

  it("兩邊合計只少了手續費", () => {
    const total = accountBalance(from, txs) + accountBalance(to, txs);
    expect(total).toBe(50000 + 1000 - 15);
  });

  it("手續費計入支出，轉帳本身不計入收支", () => {
    expect(sumIncomeExpense(txs)).toEqual({ income: 0, expense: 15, net: -15 });
    expect(sumIncomeExpense([result.transaction!])).toEqual({ income: 0, expense: 0, net: 0 });
  });
});
