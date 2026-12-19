import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import {
  buildAccountLedger,
  groupAccountLedgerByMonth,
  reconciledBalance,
  summarizeAccountMonth,
  toggleReconciled,
} from "./accountLedger";
import { accountBalance } from "./balance";
import { filterAndSortTransactions } from "./transactionQuery";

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
  return { id: `t${String(seq).padStart(3, "0")}`, createdAt: seq, updatedAt: seq, ...fields };
}

const bank = account("bank", 10000);

/** 顯示順序下的 [id, delta, balanceAfter]，方便一眼比對 */
function rows(ledger: ReturnType<typeof buildAccountLedger>) {
  return ledger.entries.map((e) => [e.tx.id, e.delta, e.balanceAfter]);
}

describe("buildAccountLedger", () => {
  it("沒有交易時最後餘額等於初始餘額", () => {
    const ledger = buildAccountLedger(bank, []);
    expect(ledger.entries).toEqual([]);
    expect(ledger.finalBalance).toBe(10000);
  });

  it("依時間正序累加，以新的在前輸出；收入加、支出減", () => {
    const a = tx({ type: "income", amount: 500, accountId: "bank", date: "2026-01-01" });
    const b = tx({ type: "expense", amount: 200, accountId: "bank", date: "2026-01-03" });
    const c = tx({ type: "expense", amount: 50, accountId: "bank", date: "2026-01-02" });
    const ledger = buildAccountLedger(bank, [a, b, c]);
    expect(rows(ledger)).toEqual([
      [b.id, -200, 10250],
      [c.id, -50, 10450],
      [a.id, 500, 10500],
    ]);
  });

  it("轉帳：轉出為負、轉入為正；與本帳戶無關的交易不列出", () => {
    const out = tx({
      type: "transfer",
      amount: 3000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-02-01",
    });
    const inbound = tx({
      type: "transfer",
      amount: 1000,
      accountId: "card",
      toAccountId: "bank",
      date: "2026-02-02",
    });
    const other = tx({ type: "expense", amount: 99, accountId: "cash", date: "2026-02-03" });
    const ledger = buildAccountLedger(bank, [out, inbound, other]);
    expect(rows(ledger)).toEqual([
      [inbound.id, 1000, 8000],
      [out.id, -3000, 7000],
    ]);
  });

  it("手續費是另一筆支出，一起扣轉出帳戶", () => {
    const transfer = tx({
      type: "transfer",
      amount: 5000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-03-01",
      time: "10:00",
    });
    const fee = tx({
      type: "expense",
      amount: 15,
      accountId: "bank",
      date: "2026-03-01",
      time: "10:00",
      feeForTransferId: transfer.id,
    });
    const ledger = buildAccountLedger(bank, [fee, transfer]);
    // 同時間依 createdAt：手續費後建立，顯示在前
    expect(rows(ledger)).toEqual([
      [fee.id, -15, 4985],
      [transfer.id, -5000, 5000],
    ]);
    expect(buildAccountLedger(account("cash"), [fee, transfer]).finalBalance).toBe(5000);
  });

  it("自己轉給自己仍列出，餘額不變", () => {
    const self = tx({
      type: "transfer",
      amount: 800,
      accountId: "bank",
      toAccountId: "bank",
      date: "2026-04-01",
    });
    const ledger = buildAccountLedger(bank, [self]);
    expect(rows(ledger)).toEqual([[self.id, 0, 10000]]);
  });

  it("同日：有時間的依時間排，沒時間的算在有時間的之前發生（顯示在後）", () => {
    // 建立順序故意與時間相反，確認是依時間而不是 createdAt
    const late = tx({
      type: "expense",
      amount: 1,
      accountId: "bank",
      date: "2026-05-01",
      time: "21:00",
    });
    const early = tx({
      type: "expense",
      amount: 10,
      accountId: "bank",
      date: "2026-05-01",
      time: "08:30",
    });
    const noTime1 = tx({ type: "income", amount: 100, accountId: "bank", date: "2026-05-01" });
    const noTime2 = tx({ type: "expense", amount: 1000, accountId: "bank", date: "2026-05-01" });
    const ledger = buildAccountLedger(bank, [late, early, noTime1, noTime2]);
    expect(rows(ledger)).toEqual([
      [late.id, -1, 9089],
      [early.id, -10, 9090],
      [noTime2.id, -1000, 9100],
      [noTime1.id, 100, 10100],
    ]);
  });

  it("顯示順序與 listTransactions（filterAndSortTransactions）完全相同", () => {
    const txs = [
      tx({ type: "expense", amount: 1, accountId: "bank", date: "2026-06-02" }),
      tx({ type: "expense", amount: 2, accountId: "bank", date: "2026-06-02", time: "09:00" }),
      tx({ type: "income", amount: 3, accountId: "bank", date: "2026-06-01", time: "23:59" }),
      tx({
        type: "transfer",
        amount: 4,
        accountId: "cash",
        toAccountId: "bank",
        date: "2026-06-02",
        time: "09:00",
      }),
      tx({ type: "expense", amount: 5, accountId: "cash", date: "2026-06-02" }),
      {
        ...tx({ type: "expense", amount: 6, accountId: "bank", date: "2026-06-02" }),
        createdAt: 0,
      },
    ];
    const listed = filterAndSortTransactions(txs, { accountId: "bank" });
    expect(buildAccountLedger(bank, txs).entries.map((e) => e.tx.id)).toEqual(
      listed.map((t) => t.id),
    );
  });

  it("隨機資料：每筆後餘額 = 前一筆後餘額 + delta，時間最新一筆之後的餘額等於 accountBalance", () => {
    const ids = ["bank", "cash", "card"];
    const types = ["income", "expense", "transfer"] as const;
    let state = 42;
    const rand = (n: number) => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state % n;
    };
    const txs: Transaction[] = [];
    for (let i = 0; i < 300; i += 1) {
      const type = types[rand(3)];
      const hasTime = rand(2) === 0;
      txs.push(
        tx({
          type,
          amount: rand(5000) + 1,
          accountId: ids[rand(3)],
          toAccountId: type === "transfer" ? ids[rand(3)] : undefined,
          date: `2026-0${rand(3) + 1}-0${rand(3) + 1}`,
          time: hasTime ? `${String(rand(24)).padStart(2, "0")}:00` : undefined,
          createdAt: rand(10),
        }),
      );
    }
    for (const id of ids) {
      const acc = account(id, rand(100000) - 50000);
      const ledger = buildAccountLedger(acc, txs);
      const expected = accountBalance(acc, txs);
      expect(ledger.finalBalance).toBe(expected);
      // 顯示順序第一筆就是時間上最後一筆
      expect(ledger.entries[0].balanceAfter).toBe(expected);
      // 由舊到新逐筆檢查
      const chronological = [...ledger.entries].reverse();
      let prev = acc.initialBalance;
      for (const e of chronological) {
        expect(e.balanceAfter).toBe(prev + e.delta);
        prev = e.balanceAfter;
      }
      // 每筆之後的餘額也等於「截至該筆」：用 listTransactions 的順序取該筆以前（含）的交易再算 accountBalance
      const listed = filterAndSortTransactions(txs, { accountId: id }).reverse();
      listed.forEach((t, i) => {
        expect(ledger.byId.get(t.id)?.balanceAfter).toBe(
          accountBalance(acc, listed.slice(0, i + 1)),
        );
      });
    }
  });
});

describe("groupAccountLedgerByMonth", () => {
  it("按月分段（新的在前），月底餘額為該月最後一筆之後的餘額，流入流出分開加總", () => {
    const txs = [
      tx({ type: "income", amount: 1000, accountId: "bank", date: "2026-01-10" }),
      tx({ type: "expense", amount: 300, accountId: "bank", date: "2026-01-20" }),
      tx({
        type: "transfer",
        amount: 200,
        accountId: "cash",
        toAccountId: "bank",
        date: "2026-03-01",
      }),
      tx({
        type: "transfer",
        amount: 500,
        accountId: "bank",
        toAccountId: "bank",
        date: "2026-03-02",
      }),
      tx({
        type: "transfer",
        amount: 50,
        accountId: "bank",
        toAccountId: "cash",
        date: "2026-03-03",
      }),
    ];
    const months = groupAccountLedgerByMonth(buildAccountLedger(bank, txs).entries);
    expect(
      months.map(({ month, entries, inflow, outflow, closingBalance }) => ({
        month,
        count: entries.length,
        inflow,
        outflow,
        closingBalance,
      })),
    ).toEqual([
      { month: "2026-03", count: 3, inflow: 200, outflow: 50, closingBalance: 10850 },
      { month: "2026-01", count: 2, inflow: 1000, outflow: 300, closingBalance: 10700 },
    ]);
  });
});

describe("summarizeAccountMonth", () => {
  it("拆成支出、收入、轉入、轉出、應收應付；自轉不計；總計為淨影響", () => {
    const friend: Account = { ...account("friend"), type: "debt" };
    const accountsById = new Map([bank, account("cash"), friend].map((a) => [a.id, a]));
    const txs = [
      tx({ type: "income", amount: 1000, accountId: "bank", date: "2026-01-01" }),
      tx({ type: "expense", amount: 300, accountId: "bank", date: "2026-01-02" }),
      tx({
        type: "transfer",
        amount: 200,
        accountId: "cash",
        toAccountId: "bank",
        date: "2026-01-03",
      }),
      tx({
        type: "transfer",
        amount: 50,
        accountId: "bank",
        toAccountId: "cash",
        date: "2026-01-04",
      }),
      tx({
        type: "transfer",
        amount: 500,
        accountId: "bank",
        toAccountId: "bank",
        date: "2026-01-05",
      }),
      tx({
        type: "transfer",
        amount: 400,
        accountId: "bank",
        toAccountId: "friend",
        date: "2026-01-06",
      }),
      tx({
        type: "transfer",
        amount: 100,
        accountId: "friend",
        toAccountId: "bank",
        date: "2026-01-07",
      }),
    ];
    const { entries } = buildAccountLedger(bank, txs);
    expect(summarizeAccountMonth(entries, "bank", accountsById)).toEqual({
      expense: { amount: 300, count: 1 },
      income: { amount: 1000, count: 1 },
      transferIn: { amount: 200, count: 1 },
      transferOut: { amount: 50, count: 1 },
      debt: { amount: -300, count: 2 },
      total: { amount: 550, count: 7 },
    });
  });
});

describe("reconciledBalance（A05）", () => {
  it("沒有勾選時等於初始餘額", () => {
    const list = [tx({ type: "expense", amount: 500, accountId: "bank", date: "2026-01-01" })];
    expect(reconciledBalance(bank, list)).toBe(10000);
  });

  it("只加總已勾選的交易", () => {
    const list = [
      tx({ type: "expense", amount: 500, accountId: "bank", date: "2026-01-01", reconciled: true }),
      tx({ type: "income", amount: 3000, accountId: "bank", date: "2026-01-02" }),
      tx({ type: "income", amount: 200, accountId: "bank", date: "2026-01-03", reconciled: true }),
      tx({
        type: "expense",
        amount: 900,
        accountId: "other",
        date: "2026-01-03",
        reconciled: true,
      }),
    ];
    expect(reconciledBalance(bank, list)).toBe(10000 - 500 + 200);
    expect(accountBalance(bank, list)).toBe(10000 - 500 + 3000 + 200);
  });

  it("轉帳兩邊各自以自己的 delta 計入，跨幣別轉入用 toAmount", () => {
    const usd = { ...account("usd", 0), currency: "USD" };
    const t = tx({
      type: "transfer",
      amount: 3000,
      toAmount: 95,
      accountId: "bank",
      toAccountId: "usd",
      date: "2026-01-01",
      reconciled: true,
    });
    expect(reconciledBalance(bank, [t])).toBe(7000);
    expect(reconciledBalance(usd, [t])).toBe(95);
  });

  it("手續費是獨立的一筆：沒勾就不扣", () => {
    const transfer = tx({
      type: "transfer",
      amount: 1000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-01-01",
      reconciled: true,
    });
    const fee = tx({
      type: "expense",
      amount: 15,
      accountId: "bank",
      date: "2026-01-01",
      feeForTransferId: transfer.id,
    });
    expect(reconciledBalance(bank, [transfer, fee])).toBe(9000);
    expect(reconciledBalance(bank, [transfer, { ...fee, reconciled: true }])).toBe(8985);
  });

  it("外幣帳戶用帳戶幣別金額，不用 baseAmount", () => {
    const usd = { ...account("usd", 100), currency: "USD" };
    const list = [
      tx({
        type: "expense",
        amount: 25,
        accountId: "usd",
        date: "2026-01-01",
        rate: "32",
        baseAmount: 800,
        reconciled: true,
      }),
    ];
    expect(reconciledBalance(usd, list)).toBe(75);
  });

  it("自轉不影響已核對餘額", () => {
    const t = tx({
      type: "transfer",
      amount: 400,
      accountId: "bank",
      toAccountId: "bank",
      date: "2026-01-01",
      reconciled: true,
    });
    expect(reconciledBalance(bank, [t])).toBe(10000);
  });
});

describe("toggleReconciled", () => {
  it("勾選設 true、取消刪欄位，其他欄位不變、不改原物件", () => {
    const t = tx({ type: "expense", amount: 5, accountId: "bank", date: "2026-01-01", note: "x" });
    const on = toggleReconciled(t, 99);
    expect(on).toEqual({ ...t, reconciled: true, updatedAt: 99 });
    expect(t.reconciled).toBeUndefined();
    const off = toggleReconciled(on, 100);
    expect("reconciled" in off).toBe(false);
    expect(off.note).toBe("x");
  });
});
