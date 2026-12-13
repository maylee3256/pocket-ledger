import { describe, expect, it } from "vitest";
import type { Account, AccountType, Transaction } from "../interface/ledger";
import { accountBalances } from "./balance";
import { accountsSubtotal, netWorthSummary } from "./netWorth";
import { groupActiveAccounts } from "./accounts";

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
  it("D04 餘額調整帳戶、X03 往來對象都不計入淨資產", () => {
    const bank = account("bank", "bank", 1000);
    const adjustment = account("adj", "adjustment", 0);
    const debt = account("friend", "debt", 0);
    const tx: Transaction[] = [
      {
        id: "t1",
        type: "transfer",
        amount: 300,
        accountId: "bank",
        toAccountId: "adj",
        date: "2025-08-01",
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: "t2",
        type: "transfer",
        amount: 200,
        accountId: "bank",
        toAccountId: "friend",
        date: "2025-08-02",
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    expect(summarize([bank, adjustment, debt], tx).primary).toEqual({
      currency: "TWD",
      assets: 500,
      liabilities: 0,
      netWorth: 500,
    });
    // 應付（往來對象負餘額）也不算負債
    const owe = account("lender", "debt", -800);
    expect(summarize([bank, owe]).primary).toEqual({
      currency: "TWD",
      assets: 1000,
      liabilities: 0,
      netWorth: 1000,
    });
    const accounts = [bank, adjustment];
    expect(accountsSubtotal(accounts, accountBalances(accounts, tx), "TWD").primary).toEqual({
      currency: "TWD",
      total: 500,
    });
  });

  it("設為不納入的帳戶不計入淨資產，群組小計仍計入", () => {
    const accounts = [
      account("cash", "cash", 1000),
      account("trust", "bank", 50000, { excludeFromNetWorth: true }),
      account("usd-card", "credit", -3000, { currency: "USD", excludeFromNetWorth: true }),
    ];
    const balances = accountBalances(accounts, []);
    expect(netWorthSummary(accounts, balances, "TWD")).toEqual({
      primary: { currency: "TWD", assets: 1000, liabilities: 0, netWorth: 1000 },
      foreign: [],
    });
    expect(accountsSubtotal(accounts, balances, "TWD").primary?.total).toBe(51000);
  });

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

describe("accountsSubtotal（A02 群組小計）", () => {
  const expense = (id: string, accountId: string, amount: number): Transaction => ({
    id,
    type: "expense",
    amount,
    accountId,
    date: "2026-12-01",
    createdAt: 0,
    updatedAt: 0,
  });

  it("主幣別餘額直接加總；信用卡欠款以負數計入", () => {
    const accounts = [
      account("cash", "cash", 1000),
      account("bank", "bank", 50000),
      account("card", "credit", 0),
    ];
    const balances = accountBalances(accounts, [expense("t1", "card", 8000)]);
    expect(accountsSubtotal(accounts, balances, "TWD")).toEqual({
      primary: { currency: "TWD", total: 43000 },
      includesConverted: false,
      foreign: [],
    });
  });

  it("外幣另列、不換算，依幣別代碼排序", () => {
    const accounts = [
      account("cash", "cash", 1000),
      account("usd", "bank", 12050, { currency: "USD" }),
      account("usd-card", "credit", -3000, { currency: "USD" }),
      account("jpy", "cash", 5000, { currency: "JPY" }),
    ];
    expect(accountsSubtotal(accounts, accountBalances(accounts, []), "TWD")).toEqual({
      primary: { currency: "TWD", total: 1000 },
      includesConverted: false,
      foreign: [
        { currency: "JPY", total: 5000 },
        { currency: "USD", total: 9050 },
      ],
    });
  });

  it("沒有主幣別帳戶時 primary 為 null；空群組兩者皆空", () => {
    const accounts = [account("usd", "bank", 100, { currency: "USD" })];
    expect(accountsSubtotal(accounts, new Map(), "TWD")).toEqual({
      primary: null,
      includesConverted: false,
      foreign: [{ currency: "USD", total: 100 }],
    });
    expect(accountsSubtotal([], new Map(), "TWD")).toEqual({
      primary: null,
      includesConverted: false,
      foreign: [],
    });
  });

  it("找不到餘額時用初始餘額", () => {
    const accounts = [account("a", "cash", 300), account("b", "credit", -100)];
    expect(accountsSubtotal(accounts, new Map([["a", 500]]), "TWD").primary).toEqual({
      currency: "TWD",
      total: 400,
    });
  });

  it("各群組小計加總 = 使用中帳戶的淨資產；分組不影響 A03 總覽", () => {
    const accounts = [
      account("cash", "cash", 1000, { group: "日常", sortOrder: 0 }),
      account("card", "credit", -2500, { group: "日常", sortOrder: 1 }),
      account("save", "bank", 80000, { group: "儲蓄", sortOrder: 2 }),
      account("etf", "investment", 30000, { group: "投資", sortOrder: 3 }),
      account("misc", "cash", 200, { sortOrder: 4 }),
    ];
    const balances = accountBalances(accounts, [expense("t1", "cash", 300)]);
    const groups = groupActiveAccounts(accounts);
    const totals = groups.map((g) => accountsSubtotal(g.accounts, balances, "TWD").primary?.total);
    expect(totals).toEqual([-1800, 80000, 30000, 200]);
    const sum = totals.reduce((a = 0, b = 0) => a + b, 0);
    const ungrouped = accounts.map((a) => ({ ...a, group: undefined }));
    expect(netWorthSummary(ungrouped, balances, "TWD").primary.netWorth).toBe(sum);
    expect(netWorthSummary(accounts, balances, "TWD")).toEqual(
      netWorthSummary(ungrouped, balances, "TWD"),
    );
  });
});
