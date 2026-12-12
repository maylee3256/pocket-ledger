import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import { buildMonthlyLedger } from "./dailyGroups";
import { buildMonthlyOverview, dailyAverageDays, monthProgress } from "./monthlyReport";

function account(id: string, currency = "TWD"): Account {
  return { id, name: id, type: "bank", currency, initialBalance: 0, archived: false, sortOrder: 0 };
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${seq}`, accountId: "cash", createdAt: seq, updatedAt: seq, ...fields };
}

const accounts = [account("cash"), account("bank"), account("usd", "USD")];

describe("monthProgress", () => {
  it("依今天判斷過去、本月、未來；跨年也正確", () => {
    expect(monthProgress("2026-12", "2026-12-12")).toBe("current");
    expect(monthProgress("2026-11", "2026-12-12")).toBe("past");
    expect(monthProgress("2025-12", "2026-01-03")).toBe("past");
    expect(monthProgress("2027-01", "2026-12-31")).toBe("future");
  });
});

describe("dailyAverageDays", () => {
  it("本月進行中：1 日到今天，含今天", () => {
    expect(dailyAverageDays("2026-12", "2026-12-12")).toBe(12);
    expect(dailyAverageDays("2026-12", "2026-12-01")).toBe(1);
    expect(dailyAverageDays("2026-12", "2026-12-31")).toBe(31);
  });

  it("過去月份：整月天數（大小月、平閏年二月）", () => {
    expect(dailyAverageDays("2026-11", "2026-12-12")).toBe(30);
    expect(dailyAverageDays("2026-10", "2026-12-12")).toBe(31);
    expect(dailyAverageDays("2026-02", "2026-12-12")).toBe(28);
    expect(dailyAverageDays("2028-02", "2028-03-01")).toBe(29);
  });

  it("未來月份：0 天", () => {
    expect(dailyAverageDays("2027-01", "2026-12-12")).toBe(0);
  });
});

describe("buildMonthlyOverview", () => {
  const txs = [
    tx({ type: "expense", amount: 1200, date: "2026-12-12" }),
    tx({ type: "transfer", amount: 20000, toAccountId: "bank", date: "2026-12-10" }),
    tx({ type: "income", amount: 50000, accountId: "bank", date: "2026-12-05" }),
    tx({ type: "expense", amount: 300, accountId: "bank", date: "2026-12-01" }),
  ];

  it("本月：收入、支出、結餘，轉帳不計入；日均以今天為止的天數計", () => {
    const o = buildMonthlyOverview("2026-12", txs, accounts, "TWD", "2026-12-12");
    expect(o.summary).toEqual({ income: 50000, expense: 1500, net: 48500 });
    expect(o.progress).toBe("current");
    expect(o.days).toBe(12);
    expect(o.dailyExpense).toBe(125); // 1500 / 12
    expect(o.count).toBe(4);
    expect(o.missingRateCount).toBe(0);
  });

  it("過去月份：日均以整月天數計，整數四捨五入", () => {
    const nov = [
      tx({ type: "expense", amount: 1000, date: "2026-11-03" }),
      tx({ type: "expense", amount: 15, date: "2026-11-28" }),
    ];
    const o = buildMonthlyOverview("2026-11", nov, accounts, "TWD", "2026-12-12");
    expect(o.days).toBe(30);
    expect(o.dailyExpense).toBe(34); // 1015 / 30 = 33.83
  });

  it("沒有交易的月份全部是 0", () => {
    const o = buildMonthlyOverview("2026-11", [], accounts, "TWD", "2026-12-12");
    expect(o.summary).toEqual({ income: 0, expense: 0, net: 0 });
    expect(o.dailyExpense).toBe(0);
    expect(o.count).toBe(0);
  });

  it("未來月份沒有日均", () => {
    const o = buildMonthlyOverview("2027-01", [], accounts, "TWD", "2026-12-12");
    expect(o.progress).toBe("future");
    expect(o.dailyExpense).toBeNull();
  });

  it("T13：外幣用 baseAmount 換算計入；缺匯率的不計入並回報筆數", () => {
    const withForeign = [
      ...txs,
      tx({
        type: "expense",
        amount: 1000,
        accountId: "usd",
        baseAmount: 31500,
        date: "2026-12-08",
      }),
      tx({ type: "expense", amount: 500, accountId: "usd", date: "2026-12-09" }),
    ];
    const o = buildMonthlyOverview("2026-12", withForeign, accounts, "TWD", "2026-12-12");
    expect(o.summary).toEqual({ income: 50000, expense: 33000, net: 17000 });
    expect(o.missingRateCount).toBe(1);
    expect(o.dailyExpense).toBe(2750); // 33000 / 12
  });

  it("完成條件：總額與首頁明細（buildMonthlyLedger）一致", () => {
    const mixed = [
      ...txs,
      tx({ type: "expense", amount: 999, accountId: "usd", baseAmount: 30969, date: "2026-12-11" }),
      tx({ type: "income", amount: 77, accountId: "usd", date: "2026-12-02" }),
      tx({ type: "expense", amount: 5, accountId: "gone", date: "2026-12-02" }),
    ];
    const overview = buildMonthlyOverview("2026-12", mixed, accounts, "TWD", "2026-12-12");
    const ledger = buildMonthlyLedger(mixed, accounts, "TWD");
    expect(overview.summary).toEqual(ledger.summary);
    expect(overview.missingRateCount).toBe(ledger.missingRateCount);
    expect(overview.count).toBe(ledger.count);
  });
});
