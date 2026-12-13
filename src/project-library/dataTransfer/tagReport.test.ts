import { describe, expect, it } from "vitest";
import type { Account, Tag, Transaction } from "../interface/ledger";
import { sumIncomeExpenseInBase } from "./currency";
import { buildTagRanking } from "./tagReport";
import { filterAndSortTransactions } from "./transactionQuery";
import { DEFAULT_SEARCH_FILTERS, toTransactionQuery } from "./transactionSearch";

const accounts: Account[] = [
  {
    id: "cash",
    name: "現金",
    type: "cash",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
  },
  {
    id: "usd",
    name: "美元",
    type: "bank",
    currency: "USD",
    initialBalance: 0,
    archived: false,
    sortOrder: 1,
  },
];
const tags: Tag[] = [
  { id: "trip", name: "旅行", sortOrder: 0 },
  { id: "work", name: "報帳", sortOrder: 1 },
  { id: "gift", name: "生日", sortOrder: 2 },
  { id: "unused", name: "沒用到", sortOrder: 3 },
];

let n = 0;
const tx = (o: Partial<Transaction>): Transaction => ({
  id: `t${++n}`,
  type: "expense",
  amount: 100,
  accountId: "cash",
  categoryId: "food",
  date: "2026-12-05",
  createdAt: n,
  updatedAt: n,
  ...o,
});

/** 同一個月：單一標籤、多標籤、沒標籤、外幣（有／缺匯率）、收入、轉帳、已刪除的標籤 */
const month: Transaction[] = [
  tx({ amount: 1200, tagIds: ["trip"] }),
  tx({ amount: 800, tagIds: ["trip", "work"] }),
  tx({ amount: 300, tagIds: ["work"] }),
  tx({ amount: 2500, tagIds: ["gift"] }),
  tx({ amount: 150 }),
  tx({ amount: 1000, accountId: "usd", rate: "31.5", baseAmount: 315, tagIds: ["trip"] }),
  tx({ amount: 500, accountId: "usd", tagIds: ["trip"] }), // 缺匯率
  tx({ amount: 40, tagIds: ["deleted"] }), // 標籤已刪除 → 未貼標籤
  tx({ amount: 60, tagIds: ["deleted", "work"] }),
  tx({ type: "income", amount: 50000, categoryId: "salary", tagIds: ["work"] }),
  // T12：退款帶原支出的標籤，從支出排行扣掉、不算收入
  tx({ type: "income", amount: 200, refundOfId: "orig", tagIds: ["trip", "work"] }),
  tx({
    type: "transfer",
    amount: 9999,
    toAccountId: "usd",
    categoryId: undefined,
    tagIds: ["trip"],
  }),
];

describe("buildTagRanking", () => {
  const ranking = buildTagRanking(month, tags, accounts, "expense", "TWD");

  it("依標籤加總、金額由大到小；多標籤交易在每個標籤各算一次；沒用到的標籤不列", () => {
    expect(ranking.rows.map((r) => [r.name, r.amount, r.count])).toEqual([
      ["生日", 2500, 1],
      ["旅行", 1200 + 800 + 315 - 200, 4],
      ["報帳", 800 + 300 + 60 - 200, 4],
    ]);
    expect(ranking.multiTagCount).toBe(2);
  });

  it("每筆只算一次的合計：有標籤 + 未貼標籤 = total；缺匯率的不計入並回報", () => {
    expect(ranking.total).toBe(1200 + 800 + 300 + 2500 + 150 + 315 + 40 + 60 - 200);
    expect(ranking.untagged).toEqual({ amount: 150 + 40, count: 2 });
    expect(ranking.taggedTotal + ranking.untagged.amount).toBe(ranking.total);
    expect(ranking.missingRateCount).toBe(1);
  });

  it("各標籤加總 = 有標籤合計 + 多標籤交易重複算的部分", () => {
    const sum = ranking.rows.reduce((s, r) => s + r.amount, 0);
    // 800 那筆與 −200 的退款都貼了兩個標籤
    expect(sum).toBe(ranking.taggedTotal + 800 - 200);
  });

  it("total 等於 R01 同一套換算的支出合計", () => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const r01 = sumIncomeExpenseInBase(month, byId, "TWD");
    expect(ranking.total).toBe(r01.summary.expense);
    expect(ranking.missingRateCount).toBe(r01.missingRateCount);
  });

  // R06 完成條件：排行加總等於篩選後總額
  it.each(["expense", "income"] as const)(
    "%s：每個標籤的金額 = 搜尋頁用同期間、同類型、該標籤篩選後的合計",
    (kind) => {
      const result = buildTagRanking(month, tags, accounts, kind, "TWD");
      const byId = new Map(accounts.map((a) => [a.id, a]));
      for (const row of result.rows) {
        const query = toTransactionQuery(
          {
            ...DEFAULT_SEARCH_FILTERS,
            period: "custom",
            from: "2026-12-01",
            to: "2026-12-31",
            tagIds: [row.tagId],
            types: [kind],
          },
          "2026-12-13",
        );
        const filtered = sumIncomeExpenseInBase(
          filterAndSortTransactions(month, query),
          byId,
          "TWD",
        );
        expect(row.amount, row.name).toBe(filtered.summary[kind]);
      }
      expect(result.rows.length).toBeGreaterThan(0);
    },
  );

  it("收入排行只看收入；沒有交易時是空的", () => {
    const income = buildTagRanking(month, tags, accounts, "income", "TWD");
    expect(income.rows).toEqual([{ tagId: "work", name: "報帳", amount: 50000, count: 1 }]);
    expect(buildTagRanking([], tags, accounts, "expense", "TWD")).toEqual({
      kind: "expense",
      rows: [],
      total: 0,
      taggedTotal: 0,
      untagged: { amount: 0, count: 0 },
      multiTagCount: 0,
      missingRateCount: 0,
    });
  });

  it("同額時依標籤順序", () => {
    const same = [tx({ amount: 100, tagIds: ["work"] }), tx({ amount: 100, tagIds: ["trip"] })];
    expect(
      buildTagRanking(same, tags, accounts, "expense", "TWD").rows.map((r) => r.tagId),
    ).toEqual(["trip", "work"]);
  });
});
