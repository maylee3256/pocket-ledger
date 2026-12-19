import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import {
  AUTOPAY_NOTE,
  autopayReminders,
  evaluateAutopay,
  hasActiveAutopay,
  latestDueStatementMonth,
  planAutopayRun,
} from "./cardAutopay";

const NOW = 99;

function card(fields: Partial<Account> = {}): Account {
  return {
    id: "card",
    name: "卡",
    type: "credit",
    currency: "TWD",
    initialBalance: 0,
    statementDay: 5,
    dueDay: 20,
    autopay: { fromAccountId: "bank", since: "2026-01-01" },
    archived: false,
    sortOrder: 0,
    ...fields,
  };
}

function bank(fields: Partial<Account> = {}): Account {
  return {
    id: "bank",
    name: "銀行",
    type: "bank",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 1,
    ...fields,
  };
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "accountId" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${seq}`, createdAt: seq, updatedAt: seq, ...fields };
}
const spend = (amount: number, date: string, reconciled = true) =>
  tx({ type: "expense", amount, accountId: "card", date, ...(reconciled ? { reconciled } : {}) });
const pay = (amount: number, date: string) =>
  tx({ type: "transfer", amount, accountId: "bank", toAccountId: "card", date });

function evaluate(
  txs: Transaction[],
  today: string,
  cardFields: Partial<Account> = {},
  accounts: Account[] = [bank()],
) {
  const c = card(cardFields);
  return evaluateAutopay(c, new Map([c, ...accounts].map((a) => [a.id, a])), txs, today, NOW);
}

describe("latestDueStatementMonth", () => {
  it("繳款日當天就是這一期；前一天還是上一期", () => {
    const billing = { statementDay: 5, dueDay: 20 };
    expect(latestDueStatementMonth(billing, "2026-03-20")).toBe("2026-03");
    expect(latestDueStatementMonth(billing, "2026-03-19")).toBe("2026-02");
  });

  it("隔月繳（25 日結帳、10 日繳款）往前找到繳款日已過的那期", () => {
    const billing = { statementDay: 25, dueDay: 10 };
    expect(latestDueStatementMonth(billing, "2026-12-26")).toBe("2026-11");
    expect(latestDueStatementMonth(billing, "2027-01-10")).toBe("2026-12");
  });
});

describe("hasActiveAutopay", () => {
  it("要是未封存的信用卡、有結帳日與繳款日", () => {
    expect(hasActiveAutopay(card())).toBe(true);
    expect(hasActiveAutopay(card({ autopay: undefined }))).toBe(false);
    expect(hasActiveAutopay(card({ dueDay: undefined }))).toBe(false);
    expect(hasActiveAutopay(card({ archived: true }))).toBe(false);
    expect(hasActiveAutopay(card({ type: "bank" }))).toBe(false);
  });
});

describe("evaluateAutopay", () => {
  it("對帳完：繳款日產生「扣款帳戶 → 卡」的轉帳，金額是未繳", () => {
    const result = evaluate([spend(1000, "2026-02-10"), spend(500, "2026-03-01")], "2026-03-20");
    expect(result).toEqual({
      kind: "pay",
      month: "2026-03",
      transaction: {
        id: "autopay-card-2026-03",
        type: "transfer",
        amount: 1500,
        accountId: "bank",
        toAccountId: "card",
        date: "2026-03-20",
        note: AUTOPAY_NOTE,
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
  });

  it("已手動繳清：無需繳款；只繳一部分：只繳差額", () => {
    const charges = [spend(1000, "2026-02-10"), spend(500, "2026-03-01")];
    expect(evaluate([...charges, pay(1500, "2026-03-15")], "2026-03-20")).toEqual({
      kind: "nothing-due",
      month: "2026-03",
    });
    const partial = evaluate([...charges, pay(600, "2026-03-15")], "2026-03-20");
    expect(partial.kind === "pay" && partial.transaction.amount).toBe(900);
  });

  it("結帳後沒有消費也是無需繳款", () => {
    expect(evaluate([], "2026-03-20")).toEqual({ kind: "nothing-due", month: "2026-03" });
  });

  it("還沒對帳完：不繳，回報未對帳筆數；繳款不算要對帳的交易", () => {
    const txs = [
      spend(1000, "2026-02-10"),
      spend(500, "2026-03-01", false),
      pay(200, "2026-02-20"),
    ];
    expect(evaluate(txs, "2026-03-25")).toEqual({
      kind: "needs-reconcile",
      month: "2026-03",
      dueDate: "2026-03-20",
      unpaid: 1300,
      unreconciledCount: 1,
    });
    txs[1] = { ...txs[1], reconciled: true };
    const result = evaluate(txs, "2026-03-25");
    expect(result.kind === "pay" && result.transaction.amount).toBe(1300);
  });

  it("很久沒開：只處理最近一期，金額含之前沒繳的欠款", () => {
    const txs = [spend(100, "2026-02-10"), spend(200, "2026-04-10"), spend(300, "2026-06-01")];
    const result = evaluate(txs, "2026-06-25");
    expect(result.kind).toBe("pay");
    if (result.kind !== "pay") return;
    expect(result.month).toBe("2026-06");
    expect(result.transaction.amount).toBe(600);
    expect(result.transaction.date).toBe("2026-06-20");
  });

  it("已處理過的期別、繳款日早於開啟那天的期別都略過", () => {
    const txs = [spend(1000, "2026-03-01")];
    expect(
      evaluate(txs, "2026-03-25", {
        autopay: { fromAccountId: "bank", since: "2026-01-01", lastMonth: "2026-03" },
      }),
    ).toEqual({ kind: "skip" });
    expect(
      evaluate(txs, "2026-04-10", { autopay: { fromAccountId: "bank", since: "2026-03-21" } }),
    ).toEqual({ kind: "skip" });
    // 開啟當天就是繳款日：照繳
    expect(
      evaluate(txs, "2026-03-20", { autopay: { fromAccountId: "bank", since: "2026-03-20" } }).kind,
    ).toBe("pay");
  });

  it("扣款帳戶封存、刪除、幣別不同：不繳，回報失效", () => {
    const txs = [spend(1000, "2026-03-01")];
    const invalid = {
      kind: "invalid-source",
      month: "2026-03",
      dueDate: "2026-03-20",
      unpaid: 1000,
    };
    expect(evaluate(txs, "2026-03-20", {}, [bank({ archived: true })])).toEqual(invalid);
    expect(evaluate(txs, "2026-03-20", {}, [])).toEqual(invalid);
    expect(evaluate(txs, "2026-03-20", {}, [bank({ currency: "USD" })])).toEqual(invalid);
  });

  it("繳款日 31 日遇到 2 月：記在月底", () => {
    const result = evaluate([spend(800, "2026-02-01")], "2026-02-28", {
      statementDay: 15,
      dueDay: 31,
    });
    expect(result.kind === "pay" && result.transaction.date).toBe("2026-02-28");
  });
});

describe("planAutopayRun", () => {
  it("繳款與無需繳款都推進 lastMonth；待對帳、失效的不推進", () => {
    const cards = [
      card({ id: "a" }),
      card({ id: "b" }),
      card({ id: "c" }),
      card({ id: "d", autopay: { fromAccountId: "gone", since: "2026-01-01" } }),
    ];
    const txs = [
      tx({ type: "expense", amount: 100, accountId: "a", date: "2026-03-01", reconciled: true }),
      tx({ type: "expense", amount: 100, accountId: "c", date: "2026-03-01" }),
      tx({ type: "expense", amount: 100, accountId: "d", date: "2026-03-01", reconciled: true }),
    ];
    const plan = planAutopayRun([...cards, bank()], txs, "2026-03-20", NOW);
    expect(plan.transactions.map((t) => [t.toAccountId, t.amount])).toEqual([["a", 100]]);
    expect(plan.accounts.map((a) => [a.id, a.autopay?.lastMonth])).toEqual([
      ["a", "2026-03"],
      ["b", "2026-03"],
    ]);
    // 推進後再算：同一期不再處理（刪掉繳款也不補回）
    const again = planAutopayRun([...plan.accounts, bank()], txs, "2026-03-25", NOW);
    expect(again).toEqual({ transactions: [], accounts: [] });

    expect(
      autopayReminders([...cards, bank()], txs, "2026-03-20").map((r) => [
        r.card.id,
        r.evaluation.kind,
      ]),
    ).toEqual([
      ["c", "needs-reconcile"],
      ["d", "invalid-source"],
    ]);
  });
});
