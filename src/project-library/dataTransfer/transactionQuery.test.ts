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

  describe("T05：同日依時間", () => {
    const ids = (list: Transaction[]) => filterAndSortTransactions(list).map((t) => t.id);

    it("同日有時間的依時間遞減，跟建立時間無關", () => {
      expect(
        ids([
          tx({ id: "morning", time: "08:30", createdAt: 3 }),
          tx({ id: "night", time: "21:00", createdAt: 1 }),
          tx({ id: "noon", time: "12:00", createdAt: 2 }),
        ]),
      ).toEqual(["night", "noon", "morning"]);
    });

    it("沒時間的排在當天有時間的之後，彼此依建立時間遞減", () => {
      expect(
        ids([
          tx({ id: "old-a", createdAt: 10 }),
          tx({ id: "early", time: "00:05", createdAt: 1 }),
          tx({ id: "old-b", createdAt: 20 }),
          tx({ id: "late", time: "23:00", createdAt: 2 }),
        ]),
      ).toEqual(["late", "early", "old-b", "old-a"]);
    });

    it("日期優先於時間；全部沒時間時跟 T05 之前一樣", () => {
      expect(
        ids([
          tx({ id: "yesterday-late", date: "2026-12-11", time: "23:59" }),
          tx({ id: "today-untimed", date: "2026-12-12" }),
          tx({ id: "today-early", date: "2026-12-12", time: "00:01" }),
        ]),
      ).toEqual(["today-early", "today-untimed", "yesterday-late"]);
      expect(
        ids([
          tx({ id: "a", createdAt: 1 }),
          tx({ id: "b", createdAt: 2 }),
          tx({ id: "c", createdAt: 2 }),
        ]),
      ).toEqual(["c", "b", "a"]);
    });

    it("同時間依建立時間遞減，再依 id", () => {
      expect(
        ids([
          tx({ id: "a", time: "10:00", createdAt: 1 }),
          tx({ id: "b", time: "10:00", createdAt: 2 }),
          tx({ id: "d", time: "10:00", createdAt: 1 }),
        ]),
      ).toEqual(["b", "d", "a"]);
    });

    it("排序結果跟輸入順序無關（全序）", () => {
      const list = [
        tx({ id: "1", time: "10:00", createdAt: 1 }),
        tx({ id: "2", createdAt: 5 }),
        tx({ id: "3", time: "09:00", createdAt: 9 }),
        tx({ id: "4", createdAt: 1 }),
        tx({ id: "5", time: "10:00", createdAt: 3 }),
      ];
      const expected = ids(list);
      expect(ids([...list].reverse())).toEqual(expected);
      expect(ids([list[2], list[4], list[0], list[3], list[1]])).toEqual(expected);
    });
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
