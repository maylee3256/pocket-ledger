import { describe, expect, it } from "vitest";
import type { TransactionQuery } from "../fetcher/LedgerSource";
import type { Account, Category, Transaction } from "../interface/ledger";
import {
  compareBySortOrder,
  createTransactionMatcher,
  expandCategoryIds,
  filterAndSortTransactions,
  matchesTransactionQuery,
  queryNeedsContext,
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

describe("L02 搜尋與篩選", () => {
  const account = (id: string, name: string): Account => ({
    id,
    name,
    type: "cash",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
  });
  const category = (o: Partial<Category> & Pick<Category, "id" | "name">): Category => ({
    kind: "expense",
    archived: false,
    sortOrder: 0,
    ...o,
  });
  const context = {
    accounts: [account("cash", "現金"), account("bank", "Bank 薪轉"), account("card", "信用卡")],
    categories: [
      category({ id: "food", name: "飲食" }),
      category({ id: "lunch", name: "午餐", parentId: "food" }),
      category({ id: "cafe", name: "Coffee", parentId: "food" }),
      category({ id: "traffic", name: "交通" }),
      category({ id: "salary", name: "薪水", kind: "income" }),
    ],
  };
  const data: Transaction[] = [
    tx({ id: "y25-lunch", date: "2025-12-31", categoryId: "lunch", note: "跨年便當" }),
    tx({ id: "food", date: "2026-01-02", categoryId: "food", accountId: "card" }),
    tx({ id: "cafe", date: "2026-01-05", categoryId: "cafe", note: "拿鐵", accountId: "card" }),
    tx({ id: "bus", date: "2026-01-06", categoryId: "traffic", note: "公車 Lunch 後" }),
    tx({ id: "pay", type: "income", date: "2026-01-10", categoryId: "salary", accountId: "bank" }),
    tx({ id: "atm", type: "transfer", date: "2026-01-11", accountId: "bank", toAccountId: "cash" }),
    tx({ id: "fee", date: "2026-01-11", categoryId: "traffic", accountId: "bank" }),
  ];
  // null 代表不給 context（undefined 會套用預設值）
  const ids = (q: TransactionQuery, ctx: typeof context | null = context) =>
    filterAndSortTransactions(data, q, ctx ?? undefined)
      .map((t) => t.id)
      .sort();

  it("帳戶多選：符合任一；轉帳的轉入帳戶也算", () => {
    expect(ids({ accountIds: ["cash"] })).toEqual(["atm", "bus", "y25-lunch"]);
    expect(ids({ accountIds: ["card", "bank"] })).toEqual(["atm", "cafe", "fee", "food", "pay"]);
  });

  it("accountId 與 accountIds 同時給時兩者都要符合（相容 L01 的單一帳戶）", () => {
    expect(ids({ accountId: "cash", accountIds: ["bank"] })).toEqual(["atm"]);
    expect(ids({ accountId: "cash" })).toEqual(ids({ accountIds: ["cash"] }));
  });

  it("分類多選：選主分類含其子分類，選子分類只含自己；轉帳不符合", () => {
    expect(ids({ categoryIds: ["food"] })).toEqual(["cafe", "food", "y25-lunch"]);
    expect(ids({ categoryIds: ["cafe"] })).toEqual(["cafe"]);
    expect(ids({ categoryIds: ["lunch", "traffic"] })).toEqual(["bus", "fee", "y25-lunch"]);
    expect(ids({ categoryIds: ["food", "salary"] })).not.toContain("atm");
  });

  it("沒有分類資料時只比對 id 本身，不展開子分類", () => {
    expect(ids({ categoryIds: ["food"] }, null)).toEqual(["food"]);
  });

  it("類型多選", () => {
    expect(ids({ types: ["transfer"] })).toEqual(["atm"]);
    expect(ids({ types: ["income", "transfer"] })).toEqual(["atm", "pay"]);
  });

  it("空陣列等同不限", () => {
    expect(ids({ accountIds: [], categoryIds: [], types: [] })).toHaveLength(data.length);
  });

  it("關鍵字比對備註、分類名稱（含主分類）、帳戶名稱（含轉入帳戶），不分大小寫", () => {
    expect(ids({ keyword: "LUNCH" })).toEqual(["bus"]);
    expect(ids({ keyword: "coffee" })).toEqual(["cafe"]);
    // 子分類「午餐」「Coffee」的主分類是「飲食」
    expect(ids({ keyword: "飲食" })).toEqual(["cafe", "food", "y25-lunch"]);
    expect(ids({ keyword: "bank" })).toEqual(["atm", "fee", "pay"]);
    // 轉帳的轉入帳戶是現金
    expect(ids({ keyword: " 現金 " })).toEqual(["atm", "bus", "y25-lunch"]);
  });

  it("沒有名稱資料時關鍵字只比對備註", () => {
    expect(ids({ keyword: "coffee" }, null)).toEqual([]);
    expect(ids({ keyword: "拿鐵" }, null)).toEqual(["cafe"]);
  });

  it("跨年期間 + 分類", () => {
    expect(ids({ from: "2025-12-01", to: "2026-01-31", categoryIds: ["food"] })).toEqual([
      "cafe",
      "food",
      "y25-lunch",
    ]);
    expect(ids({ from: "2026-01-01", to: "2026-01-31", categoryIds: ["food"] })).toEqual([
      "cafe",
      "food",
    ]);
  });

  it("期間 + 帳戶 + 分類 + 關鍵字 + 類型 同時成立", () => {
    const q: TransactionQuery = {
      from: "2025-12-31",
      to: "2026-01-31",
      accountIds: ["card", "cash"],
      categoryIds: ["food"],
      types: ["expense"],
      keyword: "拿",
    };
    expect(ids(q)).toEqual(["cafe"]);
    expect(ids({ ...q, keyword: undefined })).toEqual(["cafe", "food", "y25-lunch"]);
    expect(ids({ ...q, accountIds: ["cash"], keyword: undefined })).toEqual(["y25-lunch"]);
  });

  it("條件互斥時是空結果", () => {
    expect(ids({ types: ["transfer"], categoryIds: ["food"] })).toEqual([]);
    expect(ids({ from: "2026-02-01", to: "2026-02-28" })).toEqual([]);
    expect(ids({ accountIds: ["card"], keyword: "公車" })).toEqual([]);
    expect(ids({ accountIds: ["nobody"] })).toEqual([]);
  });

  it("結果依日期遞減排序", () => {
    const list = filterAndSortTransactions(data, { categoryIds: ["food"] }, context);
    expect(list.map((t) => t.id)).toEqual(["cafe", "food", "y25-lunch"]);
  });

  it("matchesTransactionQuery 與 createTransactionMatcher 結果一致", () => {
    const q: TransactionQuery = { categoryIds: ["food"], keyword: "便當" };
    const match = createTransactionMatcher(q, context);
    for (const t of data) expect(matchesTransactionQuery(t, q, context)).toBe(match(t));
  });

  it("queryNeedsContext：只有分類條件或關鍵字需要帳戶、分類資料", () => {
    expect(queryNeedsContext({})).toBe(false);
    expect(queryNeedsContext({ from: "2026-01-01", accountIds: ["a"], types: ["expense"] })).toBe(
      false,
    );
    expect(queryNeedsContext({ keyword: "  " })).toBe(false);
    expect(queryNeedsContext({ categoryIds: [] })).toBe(false);
    expect(queryNeedsContext({ keyword: "a" })).toBe(true);
    expect(queryNeedsContext({ categoryIds: ["food"] })).toBe(true);
  });

  it("expandCategoryIds 只展開一層", () => {
    expect([...expandCategoryIds(["food"], context.categories)].sort()).toEqual([
      "cafe",
      "food",
      "lunch",
    ]);
    expect([...expandCategoryIds(["lunch"], context.categories)]).toEqual(["lunch"]);
  });
});

describe("X04 專案", () => {
  const data = [
    tx({ id: "a", projectId: "trip" }),
    tx({ id: "b", projectId: "home" }),
    tx({ id: "c" }),
    tx({ id: "d", projectId: "trip", type: "transfer", toAccountId: "bank" }),
  ];

  it("只回傳 projectId 相符的交易（轉帳也算），沒標專案的不符合", () => {
    expect(filterAndSortTransactions(data, { projectId: "trip" }).map((t) => t.id)).toEqual([
      "d",
      "a",
    ]);
    expect(filterAndSortTransactions(data, { projectId: "none" })).toEqual([]);
  });

  it("可跟其他條件組合；不需要帳戶、分類資料", () => {
    expect(
      filterAndSortTransactions(data, { projectId: "trip", types: ["expense"] }).map((t) => t.id),
    ).toEqual(["a"]);
    expect(queryNeedsContext({ projectId: "trip" })).toBe(false);
  });
});

describe("T06 標籤", () => {
  const data = [
    tx({ id: "a", tagIds: ["trip"], createdAt: 1 }),
    tx({ id: "ab", tagIds: ["work", "trip"], createdAt: 2 }),
    tx({ id: "b", tagIds: ["work"], createdAt: 3, categoryId: "food" }),
    tx({ id: "none", createdAt: 4 }),
  ];
  const ids = (query: TransactionQuery) => filterAndSortTransactions(data, query).map((t) => t.id);

  it("貼了任一個所選標籤就符合；沒標籤的不符合；空陣列不限", () => {
    expect(ids({ tagIds: ["trip"] })).toEqual(["ab", "a"]);
    expect(ids({ tagIds: ["trip", "work"] })).toEqual(["b", "ab", "a"]);
    expect(ids({ tagIds: ["gone"] })).toEqual([]);
    expect(ids({ tagIds: [] })).toHaveLength(4);
  });

  it("跟其他條件是「且」；不需要帳戶、分類資料", () => {
    expect(ids({ tagIds: ["work"], categoryIds: ["food"] })).toEqual(["b"]);
    expect(queryNeedsContext({ tagIds: ["trip"] })).toBe(false);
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
