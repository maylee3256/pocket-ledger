import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import { monthRange } from "./dailyGroups";
import { buildMonthlyOverview } from "./monthlyReport";
import { buildMonthlyTrend, trendMonthLabel, trendMonths, trendRange } from "./trendReport";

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

describe("trendMonths／trendRange", () => {
  it("終點月往前共 N 個月，由舊到新；跨年", () => {
    expect(trendMonths("2026-03", 6)).toEqual([
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    const twelve = trendMonths("2026-12", 12);
    expect(twelve).toHaveLength(12);
    expect(twelve[0]).toBe("2026-01");
    expect(twelve[11]).toBe("2026-12");
  });

  it("查詢期間從第一個月 1 日到終點月月底（含閏年二月）", () => {
    expect(trendRange("2028-02", 6)).toEqual({ from: "2027-09-01", to: "2028-02-29" });
  });
});

describe("buildMonthlyTrend", () => {
  const txs = [
    tx({ type: "income", amount: 50000, accountId: "bank", date: "2025-11-05" }),
    tx({ type: "expense", amount: 1200, date: "2025-11-30" }),
    tx({ type: "expense", amount: 800, date: "2026-01-01" }),
    tx({ type: "transfer", amount: 20000, toAccountId: "bank", date: "2026-01-10" }),
    // 外幣：有 baseAmount 換算、沒有的不計入
    tx({ type: "expense", amount: 1000, baseAmount: 3200, accountId: "usd", date: "2026-02-14" }),
    tx({ type: "expense", amount: 500, accountId: "usd", date: "2026-02-15" }),
    tx({ type: "income", amount: 3000, date: "2026-03-31" }),
    // 範圍外：不計入
    tx({ type: "expense", amount: 99999, date: "2025-09-30" }),
    tx({ type: "expense", amount: 99999, date: "2026-04-01" }),
  ];
  const trend = buildMonthlyTrend("2026-03", 6, txs, accounts, "TWD");

  it("沒有交易的月份顯示 0，月份不會被跳過", () => {
    expect(trend.points.map((p) => p.month)).toEqual(trendMonths("2026-03", 6));
    expect(trend.points[0]).toEqual({
      month: "2025-10",
      income: 0,
      expense: 0,
      net: 0,
      missingRateCount: 0,
    });
    expect(trend.points[2]).toMatchObject({ month: "2025-12", income: 0, expense: 0, net: 0 });
  });

  it("轉帳不計入；跨年各月分開加總；範圍外的交易忽略", () => {
    expect(trend.points[1]).toMatchObject({ month: "2025-11", income: 50000, expense: 1200 });
    expect(trend.points[3]).toMatchObject({ month: "2026-01", income: 0, expense: 800, net: -800 });
    expect(trend.points[5]).toMatchObject({ month: "2026-03", income: 3000, expense: 0 });
    expect(trend.total).toEqual({ income: 53000, expense: 5200, net: 47800 });
  });

  it("外幣用 baseAmount 換算，缺匯率不計入並回報筆數", () => {
    expect(trend.points[4]).toMatchObject({ expense: 3200, missingRateCount: 1 });
    expect(trend.missingRateCount).toBe(1);
  });

  it("每月數字與 R01 月收支總覽一致", () => {
    for (const p of trend.points) {
      const { from, to } = monthRange(p.month);
      const monthTxs = txs.filter((t) => t.date >= from && t.date <= to);
      const overview = buildMonthlyOverview(p.month, monthTxs, accounts, "TWD", "2026-12-13");
      expect({ income: p.income, expense: p.expense, net: p.net }).toEqual(overview.summary);
      expect(p.missingRateCount).toBe(overview.missingRateCount);
    }
  });

  it("沒有任何交易時全部為 0", () => {
    const empty = buildMonthlyTrend("2026-12", 12, [], accounts, "TWD");
    expect(empty.points).toHaveLength(12);
    expect(empty.points.every((p) => p.income === 0 && p.expense === 0)).toBe(true);
    expect(empty.total).toEqual({ income: 0, expense: 0, net: 0 });
  });
});

describe("trendMonthLabel", () => {
  it("第一個月與 1 月帶年份，其餘只寫月", () => {
    const labels = trendMonths("2026-03", 6).map(trendMonthLabel);
    expect(labels).toEqual(["2025/10", "11月", "12月", "2026/1", "2月", "3月"]);
  });
});
