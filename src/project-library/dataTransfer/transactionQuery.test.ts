import { describe, expect, it } from "vitest";
import type { Transaction } from "../interface/ledger";
import {
  compareBySortOrder,
  filterAndSortTransactions,
  matchesTransactionQuery,
} from "./transactionQuery";

const tx = (o: Partial<Transaction>): Transaction => ({
  id: "t",
  type: "expense",
  amount: 1,
  accountId: "cash",
  date: "2026-12-12",
  createdAt: 0,
  updatedAt: 0,
  ...o,
});

describe("matchesTransactionQuery", () => {
  it("沒有條件時全部符合", () => {
    expect(matchesTransactionQuery(tx({}))).toBe(true);
  });

  it("跨年期間含頭含尾", () => {
    const q = { from: "2026-12-31", to: "2027-01-01" };
    expect(matchesTransactionQuery(tx({ date: "2026-12-30" }), q)).toBe(false);
    expect(matchesTransactionQuery(tx({ date: "2026-12-31" }), q)).toBe(true);
    expect(matchesTransactionQuery(tx({ date: "2027-01-01" }), q)).toBe(true);
    expect(matchesTransactionQuery(tx({ date: "2027-01-02" }), q)).toBe(false);
  });

  it("沒有備註的交易不符合關鍵字", () => {
    expect(matchesTransactionQuery(tx({}), { keyword: "a" })).toBe(false);
  });
});

describe("排序", () => {
  it("同日同建立時間時用 id 穩定排序", () => {
    const list = filterAndSortTransactions([tx({ id: "a" }), tx({ id: "c" }), tx({ id: "b" })]);
    expect(list.map((t) => t.id)).toEqual(["c", "b", "a"]);
  });

  it("sortOrder 相同時用 id 排序", () => {
    const items = [
      { id: "b", sortOrder: 1 },
      { id: "a", sortOrder: 1 },
      { id: "z", sortOrder: 0 },
    ];
    expect(items.sort(compareBySortOrder).map((i) => i.id)).toEqual(["z", "a", "b"]);
  });
});
