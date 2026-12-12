import { describe, expect, it } from "vitest";
import type { Account, AccountType, Transaction } from "../interface/ledger";
import { accountBalances } from "./balance";
import { netWorthSummary } from "./netWorth";

function account(
  id: string,
  type: AccountType,
  initialBalance: number,
  extra: Partial<Account> = {},
): Account {
  return {
    id,
    name: id,
    type,
    currency: "TWD",
    initialBalance,
    archived: false,
    sortOrder: 0,
    ...extra,
  };
}

function summarize(accounts: Account[], transactions: Transaction[] = []) {
  return netWorthSummary(accounts, accountBalances(accounts, transactions), "TWD");
}

describe("netWorthSummary", () => {
  it("沒有帳戶：主幣別三個數字都是 0、沒有外幣", () => {
    expect(summarize([])).toEqual({
      primary: { currency: "TWD", assets: 0, liabilities: 0, netWorth: 0 },
      foreign: [],
    });
  });

  it("只有現金：全部是資產", () => {
    const { primary } = summarize([account("cash", "cash", 1500)]);
    expect(primary).toEqual({ currency: "TWD", assets: 1500, liabilities: 0, netWorth: 1500 });
  });

  it("信用卡欠款算負債，以正數表示；淨資產 = 資產 − 負債", () => {
    const accounts = [
      account("cash", "cash", 1000),
      account("bank", "bank", 50000),
      account("card", "credit", 0),
    ];
    const transactions: Transaction[] = [
      {
        id: "t1",
        type: "expense",
        amount: 8000,
        accountId: "card",
        date: "2026-12-01",
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    const { primary } = summarize(accounts, transactions);
    expect(primary).toEqual({ currency: "TWD", assets: 51000, liabilities: 8000, netWorth: 43000 });
  });

  it("信用卡溢繳（正餘額）計入資產，不讓負債變負數", () => {
    const { primary } = summarize([account("card", "credit", 300), account("cash", "cash", 100)]);
    expect(primary).toEqual({ currency: "TWD", assets: 400, liabilities: 0, netWorth: 400 });
  });

  it("非信用卡透支也計入負債，淨資產可為負", () => {
    const { primary } = summarize([account("bank", "bank", -2000), account("cash", "cash", 500)]);
    expect(primary).toEqual({ currency: "TWD", assets: 500, liabilities: 2000, netWorth: -1500 });
  });

  it("封存帳戶仍計入", () => {
    const { primary } = summarize([
      account("cash", "cash", 1000),
      account("old-bank", "bank", 700, { archived: true }),
      account("old-card", "credit", -200, { archived: true }),
    ]);
    expect(primary).toEqual({ currency: "TWD", assets: 1700, liabilities: 200, netWorth: 1500 });
  });

  it("外幣帳戶不併入主幣別，另列各幣別小計並依代碼排序", () => {
    const summary = summarize([
      account("cash", "cash", 1000),
      account("usd", "bank", 12050, { currency: "USD" }),
      account("usd-card", "credit", -3000, { currency: "USD" }),
      account("jpy", "cash", 5000, { currency: "JPY" }),
    ]);
    expect(summary.primary).toEqual({
      currency: "TWD",
      assets: 1000,
      liabilities: 0,
      netWorth: 1000,
    });
    expect(summary.foreign).toEqual([
      { currency: "JPY", assets: 5000, liabilities: 0, netWorth: 5000 },
      { currency: "USD", assets: 12050, liabilities: 3000, netWorth: 9050 },
    ]);
  });

  it("只有外幣帳戶時主幣別仍回傳 0", () => {
    const summary = summarize([account("usd", "bank", 100, { currency: "USD" })]);
    expect(summary.primary.netWorth).toBe(0);
    expect(summary.foreign).toHaveLength(1);
  });

  it("balances 裡沒有的帳戶用初始餘額；餘額 0 不影響", () => {
    const summary = netWorthSummary(
      [account("a", "cash", 300), account("zero", "credit", 0)],
      new Map(),
      "TWD",
    );
    expect(summary.primary).toEqual({
      currency: "TWD",
      assets: 300,
      liabilities: 0,
      netWorth: 300,
    });
  });
});
