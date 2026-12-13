import { describe, expect, it } from "vitest";
import type { Account, AccountType, Transaction } from "../interface/ledger";
import { accountBalance, accountBalances } from "./balance";
import { latestRates, valuationRates } from "./currency";
import { buildInstallments } from "./installments";
import { netWorthSummary } from "./netWorth";
import { netWorthAsOf, netWorthTrend, trendMonths } from "./netWorthTrend";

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

let seq = 0;
function tx(
  type: Transaction["type"],
  amount: number,
  accountId: string,
  date: string,
  extra: Partial<Transaction> = {},
): Transaction {
  seq++;
  return {
    id: `t${seq}`,
    type,
    amount,
    accountId,
    date,
    createdAt: seq,
    updatedAt: seq,
    ...extra,
  };
}

describe("netWorthTrend", () => {
  it("每個月的淨資產 = 當月月底各帳戶餘額依 A03 規則加總", () => {
    const bank = account("bank", "bank", 10_000);
    const card = account("card", "credit", 0);
    const old = account("old", "cash", 500, { archived: true });
    const accounts = [bank, card, old];
    const transactions = [
      tx("income", 30_000, "bank", "2026-01-31"),
      tx("expense", 4_000, "card", "2026-02-01"),
      tx("transfer", 1_500, "bank", "2026-02-28", { toAccountId: "card" }),
      tx("expense", 200, "old", "2026-03-15"),
    ];
    const points = netWorthTrend(accounts, transactions, ["2026-01", "2026-02", "2026-03"], "TWD");

    for (const point of points) {
      // 逐帳戶用 accountBalance(asOf 月底) 算，再照 A03 的正負分資產負債
      let assets = 0;
      let liabilities = 0;
      for (const a of accounts) {
        const b = accountBalance(a, transactions, { asOf: point.asOf });
        if (b > 0) assets += b;
        else liabilities -= b;
      }
      expect(point).toMatchObject({ assets, liabilities, netWorth: assets - liabilities });
    }
    expect(points.map((p) => p.asOf)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    // 1 月底：10,000 + 30,000 + 封存現金 500
    expect(points[0]).toMatchObject({ assets: 40_500, liabilities: 0, netWorth: 40_500 });
    // 2 月底：卡欠 4,000 − 繳 1,500 = 欠 2,500 算負債；銀行 38,500
    expect(points[1]).toMatchObject({ assets: 39_000, liabilities: 2_500, netWorth: 36_500 });
    expect(points[2]).toMatchObject({ netWorth: 36_300 });
  });

  it("月底之後的交易（含分期的未來期數）不計入該月", () => {
    const bank = account("bank", "bank", 0);
    const card = account("card", "credit", 0);
    const template = tx("expense", 12_000, "card", "2026-01-20", { id: "inst" });
    const { transactions: installments } = buildInstallments(template, 3, { now: 0 });
    const transactions = [
      tx("income", 50_000, "bank", "2026-01-10"),
      // 隔月 1 日的交易不算 1 月
      tx("expense", 999, "bank", "2026-02-01"),
      ...installments,
    ];
    expect(installments.map((t) => t.date)).toEqual(["2026-01-20", "2026-02-20", "2026-03-20"]);

    const [jan, feb, mar] = netWorthTrend(
      [bank, card],
      transactions,
      ["2026-01", "2026-02", "2026-03"],
      "TWD",
    );
    expect(jan).toMatchObject({ assets: 50_000, liabilities: 4_000, netWorth: 46_000 });
    expect(feb).toMatchObject({ assets: 49_001, liabilities: 8_000, netWorth: 41_001 });
    expect(mar).toMatchObject({ assets: 49_001, liabilities: 12_000, netWorth: 37_001 });
  });

  it("D04 餘額調整帳戶、X03 往來對象都不計入", () => {
    const bank = account("bank", "bank", 1_000);
    const adj = account("adj", "adjustment", 0);
    const friend = account("friend", "debt", 0);
    const transactions = [
      tx("transfer", 300, "adj", "2026-05-01", { toAccountId: "bank" }),
      tx("transfer", 200, "bank", "2026-05-02", { toAccountId: "friend" }),
    ];
    const [may] = netWorthTrend([bank, adj, friend], transactions, ["2026-05"], "TWD");
    // 只算銀行 1,100；應收 200 不算資產，調整帳戶 −300 不算負債
    expect(may).toMatchObject({ assets: 1_100, liabilities: 0, netWorth: 1_100 });
  });

  it("外幣用月底當時最近一筆交易的匯率換算；缺匯率的幣別另列", () => {
    const twd = account("twd", "bank", 0);
    const usd = account("usd", "bank", 0, { currency: "USD" });
    const jpy = account("jpy", "cash", 10_000, { currency: "JPY" });
    const transactions = [
      // 1 月：TWD 3,100 換 USD 100.00 → 匯率 31
      tx("transfer", 3_100, "twd", "2026-01-05", { toAccountId: "usd", toAmount: 10_000 }),
      // 2 月：一筆 USD 支出記了匯率 32
      tx("expense", 1_000, "usd", "2026-02-10", { rate: "32", baseAmount: 320 }),
    ];
    const [jan, feb] = netWorthTrend([twd, usd, jpy], transactions, ["2026-01", "2026-02"], "TWD");
    // 1 月底：TWD −3,100（負債）+ USD 100 × 31
    expect(jan).toMatchObject({ assets: 3_100, liabilities: 3_100, netWorth: 0 });
    // 2 月底：USD 90 × 32 = 2,880
    expect(feb).toMatchObject({ assets: 2_880, liabilities: 3_100, netWorth: -220 });
    expect(jan.missingCurrencies).toEqual(["JPY"]);
  });

  it("帳戶設定的估值匯率優先（跟 A03 一樣）", () => {
    const usd = account("usd", "bank", 10_000, { currency: "USD", exchangeRate: "30" });
    const transactions = [
      tx("expense", 1_000, "usd", "2026-03-01", { rate: "33", baseAmount: 330 }),
    ];
    const [point] = netWorthTrend([usd], transactions, ["2026-03"], "TWD");
    expect(point.netWorth).toBe(2_700);
    expect(point.missingCurrencies).toEqual([]);
  });

  it("不同月份套用不同匯率：日期 ≤ 月底的最近一筆；之前沒有紀錄用交易匯率，再沒有列缺匯率", () => {
    const usd = account("usd", "bank", 10_000, {
      currency: "USD",
      exchangeRates: [
        { date: "2026-02-15", rate: "30" },
        { date: "2026-03-31", rate: "32" },
        { date: "2026-05-01", rate: "29" },
      ],
    });
    const jpy = account("jpy", "cash", 10_000, { currency: "JPY", sortOrder: 1 });
    const transactions = [
      // 1 月：只有交易匯率 31（USD 的紀錄從 2 月中才開始）
      tx("expense", 1, "usd", "2026-01-10", { rate: "31", baseAmount: 0 }),
    ];
    const months = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];
    const points = netWorthTrend([usd, jpy], transactions, months, "TWD");
    // USD 99.99（10,000 − 1 分）
    expect(points.map((p) => p.netWorth)).toEqual([
      0, // 12 月：沒有紀錄也沒有交易匯率 → USD 缺匯率
      3_100, // 1 月：交易匯率 31（99.99 × 31 = 3,099.69 → 3,100）
      3_000, // 2 月：2/15 的 30
      3_200, // 3 月：3/31（當天月底，含）的 32
      3_200, // 4 月：沿用 3/31 的 32
      2_900, // 5 月：5/1 的 29
    ]);
    expect(points[0].missingCurrencies).toEqual(["JPY", "USD"]);
    expect(points[1].missingCurrencies).toEqual(["JPY"]);
  });

  it("R08 之前沒有日期的舊估值匯率：每個月都套用，新的紀錄從它的日期起取代", () => {
    const usd = account("usd", "bank", 10_000, {
      currency: "USD",
      exchangeRate: "30",
      exchangeRates: [{ date: "2026-03-10", rate: "33" }],
    });
    const points = netWorthTrend([usd], [], ["2026-01", "2026-02", "2026-03"], "TWD");
    expect(points.map((p) => p.netWorth)).toEqual([3_000, 3_000, 3_300]);
  });

  it("月底在所有交易之後時，結果與帳戶頁 A03 總覽完全相同", () => {
    const accounts = [
      account("twd", "bank", 5_000),
      account("card", "credit", 0, { archived: true }),
      account("usd", "bank", 2_000, { currency: "USD", sortOrder: 1 }),
      account("adj", "adjustment", 0),
    ];
    const transactions = [
      tx("expense", 7_000, "card", "2026-04-02"),
      tx("transfer", 3_200, "twd", "2026-04-03", { toAccountId: "usd", toAmount: 10_000 }),
      tx("transfer", 50, "adj", "2026-04-04", { toAccountId: "twd" }),
    ];
    const balances = accountBalances(accounts, transactions);
    const rates = valuationRates(accounts, latestRates(transactions, accounts, "TWD"), "TWD");
    const a03 = netWorthSummary(accounts, balances, "TWD", rates);
    expect(netWorthAsOf(accounts, transactions, "2026-04-30", "TWD")).toEqual(a03);
    const [point] = netWorthTrend(accounts, transactions, ["2026-04"], "TWD");
    expect(point).toMatchObject({
      assets: a03.primary.assets,
      liabilities: a03.primary.liabilities,
      netWorth: a03.primary.netWorth,
    });
  });
});

describe("trendMonths", () => {
  const txs = [{ date: "2025-11-03" }, { date: "2026-02-01" }];

  it("終點往前 count 個月、由舊到新", () => {
    expect(trendMonths("2026-03", 3, txs)).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  it("不早於第一筆交易的月份，跨年正確", () => {
    expect(trendMonths("2026-03", 12, txs)).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
  });

  it("沒有交易或第一筆在終點之後只回終點月", () => {
    expect(trendMonths("2026-03", 12, [])).toEqual(["2026-03"]);
    expect(trendMonths("2025-01", 12, txs)).toEqual(["2025-01"]);
  });
});
