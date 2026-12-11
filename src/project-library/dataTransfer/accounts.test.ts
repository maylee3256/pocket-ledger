import { describe, expect, it } from "vitest";
import type { Account } from "../interface/ledger";
import {
  accountFromDraft,
  accountTypeLabel,
  ACCOUNT_TYPE_OPTIONS,
  changedSortOrders,
  draftFromAccount,
  groupAccounts,
  initialBalanceInput,
  moveAccount,
  nextSortOrder,
  parseInitialBalance,
  parseMonthDay,
  renumberAccounts,
  selectableAccounts,
} from "./accounts";

function account(overrides: Partial<Account> & Pick<Account, "id">): Account {
  return {
    name: overrides.id,
    type: "cash",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
    ...overrides,
  };
}

const ids = (list: Account[]) => list.map((a) => a.id);

describe("accountTypeLabel", () => {
  it("每個類型都有繁中名稱", () => {
    expect(ACCOUNT_TYPE_OPTIONS.map((o) => o.value)).toEqual([
      "cash",
      "bank",
      "credit",
      "e-wallet",
      "investment",
      "other",
    ]);
    expect(accountTypeLabel("credit")).toBe("信用卡");
    expect(accountTypeLabel("e-wallet")).toBe("電子支付");
  });
});

describe("selectableAccounts（記帳選單）", () => {
  const accounts = [
    account({ id: "card", sortOrder: 2 }),
    account({ id: "old", sortOrder: 0, archived: true }),
    account({ id: "cash", sortOrder: 1 }),
    account({ id: "bank", sortOrder: 1 }),
  ];

  it("封存帳戶不出現，依 sortOrder 排序，同值依 id", () => {
    expect(ids(selectableAccounts(accounts))).toEqual(["bank", "cash", "card"]);
  });

  it("編輯舊交易時可保留原本已封存的帳戶", () => {
    expect(ids(selectableAccounts(accounts, "old"))).toEqual(["old", "bank", "cash", "card"]);
  });

  it("不改動傳入的陣列", () => {
    const copy = [...accounts];
    selectableAccounts(accounts);
    expect(accounts).toEqual(copy);
  });
});

describe("groupAccounts", () => {
  it("分成使用中與已封存，各自排序", () => {
    const { active, archived } = groupAccounts([
      account({ id: "b", sortOrder: 3, archived: true }),
      account({ id: "a", sortOrder: 2 }),
      account({ id: "c", sortOrder: 1, archived: true }),
      account({ id: "d", sortOrder: 0 }),
    ]);
    expect(ids(active)).toEqual(["d", "a"]);
    expect(ids(archived)).toEqual(["c", "b"]);
  });
});

describe("nextSortOrder", () => {
  it("沒有帳戶時為 0，否則為最大值 + 1", () => {
    expect(nextSortOrder([])).toBe(0);
    expect(nextSortOrder([{ sortOrder: 4 }, { sortOrder: 1 }])).toBe(5);
  });
});

describe("排序重新編號", () => {
  const accounts = [
    account({ id: "a", sortOrder: 10 }),
    account({ id: "x", sortOrder: 15, archived: true }),
    account({ id: "b", sortOrder: 20 }),
    account({ id: "c", sortOrder: 20 }),
  ];

  it("renumberAccounts：使用中在前、封存在後，sortOrder 連續", () => {
    const result = renumberAccounts(accounts);
    expect(ids(result)).toEqual(["a", "b", "c", "x"]);
    expect(result.map((a) => a.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it("上移：與前一個交換，結果 sortOrder 連續", () => {
    const result = moveAccount(accounts, "c", "up");
    expect(ids(result)).toEqual(["a", "c", "b", "x"]);
    expect(result.map((a) => a.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it("下移：與下一個交換；跨過中間的封存帳戶", () => {
    expect(ids(moveAccount(accounts, "a", "down"))).toEqual(["b", "a", "c", "x"]);
  });

  it("已在頂端上移、底端下移時順序不變", () => {
    expect(ids(moveAccount(accounts, "a", "up"))).toEqual(["a", "b", "c", "x"]);
    expect(ids(moveAccount(accounts, "c", "down"))).toEqual(["a", "b", "c", "x"]);
  });

  it("封存帳戶在已封存組內移動，不會跑進使用中", () => {
    const withTwoArchived = [...accounts, account({ id: "y", sortOrder: 0, archived: true })];
    expect(ids(moveAccount(withTwoArchived, "x", "up"))).toEqual(["a", "b", "c", "x", "y"]);
    expect(ids(moveAccount(withTwoArchived, "x", "down"))).toEqual(["a", "b", "c", "y", "x"]);
  });

  it("找不到 id 時只重新編號", () => {
    expect(ids(moveAccount(accounts, "nope", "up"))).toEqual(["a", "b", "c", "x"]);
  });

  it("不改動傳入的帳戶物件", () => {
    moveAccount(accounts, "c", "up");
    expect(accounts[0].sortOrder).toBe(10);
  });

  it("changedSortOrders 只回傳 sortOrder 有變的帳戶", () => {
    const before = renumberAccounts(accounts);
    const after = moveAccount(before, "c", "up");
    expect(ids(changedSortOrders(before, after))).toEqual(["c", "b"]);
  });
});

describe("parseInitialBalance", () => {
  it("正數、負數都轉成整數最小單位", () => {
    expect(parseInitialBalance("1,234", "TWD")).toBe(1234);
    expect(parseInitialBalance("-5000", "TWD")).toBe(-5000);
    expect(parseInitialBalance("-12.5", "USD")).toBe(-1250);
  });

  it("空字串視為 0；-0 視為 0", () => {
    expect(parseInitialBalance("", "TWD")).toBe(0);
    expect(parseInitialBalance("-0", "TWD")).toBe(0);
    expect(Object.is(parseInitialBalance("-0", "TWD"), -0)).toBe(false);
  });

  it("無效輸入回 null", () => {
    expect(parseInitialBalance("-", "TWD")).toBeNull();
    expect(parseInitialBalance("abc", "TWD")).toBeNull();
    expect(parseInitialBalance("10.5", "TWD")).toBeNull();
    expect(parseInitialBalance("1.234", "USD")).toBeNull();
    expect(parseInitialBalance("--5", "TWD")).toBeNull();
  });
});

describe("initialBalanceInput", () => {
  it("整數最小單位轉回可編輯字串，可再解析回原值", () => {
    expect(initialBalanceInput(-1250, "USD")).toBe("-12.50");
    expect(initialBalanceInput(5, "USD")).toBe("0.05");
    expect(initialBalanceInput(-5000, "TWD")).toBe("-5000");
    expect(initialBalanceInput(0, "TWD")).toBe("");
    for (const [amount, currency] of [
      [-1250, "USD"],
      [5, "USD"],
      [123456, "TWD"],
      [-7, "JPY"],
    ] as const) {
      expect(parseInitialBalance(initialBalanceInput(amount, currency), currency)).toBe(amount);
    }
  });
});

describe("parseMonthDay", () => {
  it("空白為未設定，1–31 有效，其餘無效", () => {
    expect(parseMonthDay("")).toBeUndefined();
    expect(parseMonthDay("1")).toBe(1);
    expect(parseMonthDay("31")).toBe(31);
    expect(parseMonthDay("0")).toBeNull();
    expect(parseMonthDay("32")).toBeNull();
    expect(parseMonthDay("1.5")).toBeNull();
  });
});

describe("accountFromDraft", () => {
  it("新增：名稱去空白、初始餘額轉整數、預設未封存", () => {
    const result = accountFromDraft(
      { ...draftFromAccount(), name: "  錢包 ", initialBalance: "1,000" },
      { id: "n1", sortOrder: 3 },
    );
    expect(result.account).toEqual({
      id: "n1",
      name: "錢包",
      type: "cash",
      currency: "TWD",
      initialBalance: 1000,
      archived: false,
      sortOrder: 3,
    });
  });

  it("信用卡可帶負的初始餘額與結帳日／繳款日", () => {
    const result = accountFromDraft(
      {
        ...draftFromAccount(),
        name: "信用卡",
        type: "credit",
        initialBalance: "-8000",
        statementDay: "15",
        dueDay: "3",
      },
      { id: "c1", sortOrder: 0 },
    );
    expect(result.account).toMatchObject({ initialBalance: -8000, statementDay: 15, dueDay: 3 });
  });

  it("修改：保留封存狀態、排序與其他欄位；改成非信用卡時清掉結帳日", () => {
    const original = account({
      id: "c1",
      type: "credit",
      archived: true,
      sortOrder: 7,
      statementDay: 15,
      dueDay: 3,
    });
    const draft = { ...draftFromAccount(original), type: "bank" as const, name: "改名" };
    const result = accountFromDraft(draft, original);
    expect(result.account).toEqual({
      id: "c1",
      name: "改名",
      type: "bank",
      currency: "TWD",
      initialBalance: 0,
      archived: true,
      sortOrder: 7,
    });
  });

  it("草稿來回轉換不失真", () => {
    const original = account({
      id: "u1",
      name: "美金帳戶",
      currency: "USD",
      initialBalance: -1250,
      type: "credit",
      statementDay: 20,
    });
    expect(accountFromDraft(draftFromAccount(original), original).account).toEqual(original);
  });

  it("欄位錯誤時回傳 errors，不產生帳戶", () => {
    const result = accountFromDraft(
      {
        ...draftFromAccount(),
        name: " ",
        type: "credit",
        initialBalance: "1.5",
        statementDay: "40",
        dueDay: "x",
      },
      { id: "e", sortOrder: 0 },
    );
    expect(result.account).toBeUndefined();
    expect(Object.keys(result.errors ?? {}).sort()).toEqual([
      "dueDay",
      "initialBalance",
      "name",
      "statementDay",
    ]);
  });

  it("非信用卡忽略結帳日欄位的內容", () => {
    const result = accountFromDraft(
      { ...draftFromAccount(), name: "銀行", type: "bank", statementDay: "99" },
      { id: "b", sortOrder: 0 },
    );
    expect(result.account?.statementDay).toBeUndefined();
  });
});
