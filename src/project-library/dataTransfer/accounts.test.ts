import { describe, expect, it } from "vitest";
import type { Account } from "../interface/ledger";
import {
  accountFromDraft,
  availableCredit,
  accountGroupNames,
  accountTypeLabel,
  ACCOUNT_TYPE_OPTIONS,
  changedSortOrders,
  draftFromAccount,
  groupAccounts,
  groupActiveAccounts,
  hasAccountGroups,
  initialBalanceInput,
  moveAccount,
  moveAccountGroup,
  moveAccountGroupTo,
  moveAccountTo,
  nextSortOrder,
  normalizeGroupName,
  parseInitialBalance,
  parseMonthDay,
  placeSavedAccount,
  renumberAccounts,
  selectableAccounts,
  UNGROUPED_KEY,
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

  it("往來對象與 D04 餘額調整帳戶不出現", () => {
    const withHidden = [
      ...accounts,
      account({ id: "friend", type: "debt" }),
      account({ id: "adj", type: "adjustment" }),
    ];
    expect(ids(selectableAccounts(withHidden))).toEqual(["bank", "cash", "card"]);
    expect(accountTypeLabel("adjustment")).toBe("餘額調整");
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

  it("moveAccountTo：拖到組內指定位置，超出範圍夾在頭尾", () => {
    expect(ids(moveAccountTo(accounts, "c", 0))).toEqual(["c", "a", "b", "x"]);
    expect(ids(moveAccountTo(accounts, "a", 1))).toEqual(["b", "a", "c", "x"]);
    expect(ids(moveAccountTo(accounts, "a", 99))).toEqual(["b", "c", "a", "x"]);
    expect(ids(moveAccountTo(accounts, "nope", 0))).toEqual(["a", "b", "c", "x"]);
  });

  it("moveAccountTo：有群組時只在同組內移動", () => {
    const grouped = [
      account({ id: "a", sortOrder: 0, group: "銀行" }),
      account({ id: "b", sortOrder: 1, group: "銀行" }),
      account({ id: "c", sortOrder: 2, group: "現金" }),
      account({ id: "d", sortOrder: 3, group: "現金" }),
    ];
    expect(ids(moveAccountTo(grouped, "d", 0))).toEqual(["a", "b", "d", "c"]);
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
  describe("自動扣繳", () => {
    const creditDraft = {
      ...draftFromAccount(),
      name: "卡",
      type: "credit" as const,
      statementDay: "5",
      dueDay: "20",
      autopayFromAccountId: "bank",
    };

    it("新開啟：開始日期記今天", () => {
      const result = accountFromDraft(creditDraft, { id: "c", sortOrder: 0 }, "TWD", "2026-12-19");
      expect(result.account?.autopay).toEqual({ fromAccountId: "bank", since: "2026-12-19" });
      expect(draftFromAccount(result.account).autopayFromAccountId).toBe("bank");
    });

    it("原本就開著：換扣款帳戶時保留開始日期與已處理期別；清空就關閉", () => {
      const base = {
        id: "c",
        sortOrder: 0,
        autopay: { fromAccountId: "bank", since: "2026-01-01", lastMonth: "2026-11" },
      };
      const changed = accountFromDraft(
        { ...creditDraft, autopayFromAccountId: "bank2" },
        base,
        "TWD",
        "2026-12-19",
      );
      expect(changed.account?.autopay).toEqual({
        fromAccountId: "bank2",
        since: "2026-01-01",
        lastMonth: "2026-11",
      });
      const off = accountFromDraft({ ...creditDraft, autopayFromAccountId: "" }, base);
      expect(off.account?.autopay).toBeUndefined();
    });

    it("沒填結帳日或繳款日不能開；改成其他類型時清掉", () => {
      expect(
        accountFromDraft({ ...creditDraft, dueDay: "" }, { id: "c", sortOrder: 0 }).errors?.autopay,
      ).toBeDefined();
      const base = {
        id: "c",
        sortOrder: 0,
        autopay: { fromAccountId: "bank", since: "2026-01-01" },
      };
      expect(
        accountFromDraft({ ...creditDraft, type: "bank" }, base).account?.autopay,
      ).toBeUndefined();
    });
  });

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

  it("信用卡額度：存整數、可清空、負數報錯；改成非信用卡就清掉；可用額度 = 額度 + 餘額", () => {
    const base = { ...draftFromAccount(), name: "卡", type: "credit" as const };
    const ok = accountFromDraft({ ...base, creditLimit: "50,000" }, { id: "c1", sortOrder: 0 });
    expect(ok.account?.creditLimit).toBe(50000);
    expect(draftFromAccount(ok.account).creditLimit).toBe("50000");
    expect(
      accountFromDraft({ ...base, creditLimit: " " }, { id: "c1", sortOrder: 0 }).account,
    ).not.toHaveProperty("creditLimit");
    expect(
      accountFromDraft({ ...base, creditLimit: "-1" }, { id: "c1", sortOrder: 0 }).errors,
    ).toHaveProperty("creditLimit");
    const cash = accountFromDraft(
      { ...draftFromAccount(ok.account), type: "cash" },
      { ...ok.account!, id: "c1", sortOrder: 0 },
    );
    expect(cash.account).not.toHaveProperty("creditLimit");
    expect(availableCredit(ok.account!, -12000)).toBe(38000);
    expect(availableCredit({ type: "credit" }, -12000)).toBeUndefined();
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

describe("帳戶群組（A02）", () => {
  // 刻意讓 sortOrder 交錯，模擬舊資料或匯入資料
  const accounts = [
    account({ id: "cash", sortOrder: 0, group: "日常" }),
    account({ id: "save", sortOrder: 1, group: "儲蓄" }),
    account({ id: "loose", sortOrder: 2 }),
    account({ id: "card", sortOrder: 3, group: " 日常 " }),
    account({ id: "old", sortOrder: 4, group: "投資", archived: true }),
    account({ id: "fund", sortOrder: 5, group: "儲蓄" }),
  ];

  it("normalizeGroupName：去空白、縮連續空白，空字串為未分組", () => {
    expect(normalizeGroupName("  日常  ")).toBe("日常");
    expect(normalizeGroupName("長期  投資")).toBe("長期 投資");
    expect(normalizeGroupName("   ")).toBeUndefined();
    expect(normalizeGroupName(undefined)).toBeUndefined();
  });

  it("groupActiveAccounts：依組內最小 sortOrder 排群組，組內依 sortOrder；封存不分組", () => {
    const groups = groupActiveAccounts(accounts);
    expect(groups.map((g) => [g.key, g.name, ids(g.accounts)])).toEqual([
      ["日常", "日常", ["cash", "card"]],
      ["儲蓄", "儲蓄", ["save", "fund"]],
      [UNGROUPED_KEY, undefined, ["loose"]],
    ]);
  });

  it("hasAccountGroups：只要有一個帳戶（含封存）設了群組", () => {
    expect(hasAccountGroups(accounts)).toBe(true);
    expect(hasAccountGroups([account({ id: "a" }), account({ id: "b", group: " " })])).toBe(false);
  });

  it("accountGroupNames：依群組順序，再接只剩封存帳戶的群組", () => {
    expect(accountGroupNames(accounts)).toEqual(["日常", "儲蓄", "投資"]);
  });

  it("renumberAccounts：同群組排成連續一段，封存在最後", () => {
    const result = renumberAccounts(accounts);
    expect(ids(result)).toEqual(["cash", "card", "save", "fund", "loose", "old"]);
    expect(result.map((a) => a.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("moveAccount 只在群組內移動，組頂上移、組底下移不跨組", () => {
    expect(ids(moveAccount(accounts, "card", "up"))).toEqual([
      "card",
      "cash",
      "save",
      "fund",
      "loose",
      "old",
    ]);
    // card 是「日常」最後一個，下移不會跑到「儲蓄」
    expect(ids(moveAccount(accounts, "card", "down"))).toEqual(ids(renumberAccounts(accounts)));
    // save 是「儲蓄」第一個，上移不會跑到「日常」
    expect(ids(moveAccount(accounts, "save", "up"))).toEqual(ids(renumberAccounts(accounts)));
  });

  it("moveAccountGroup：整組與相鄰群組交換；頂端、底端、找不到 key 時順序不變", () => {
    expect(ids(moveAccountGroup(accounts, "儲蓄", "up"))).toEqual([
      "save",
      "fund",
      "cash",
      "card",
      "loose",
      "old",
    ]);
    expect(ids(moveAccountGroup(accounts, UNGROUPED_KEY, "up"))).toEqual([
      "cash",
      "card",
      "loose",
      "save",
      "fund",
      "old",
    ]);
    const unchanged = ids(renumberAccounts(accounts));
    expect(ids(moveAccountGroup(accounts, "日常", "up"))).toEqual(unchanged);
    expect(ids(moveAccountGroup(accounts, UNGROUPED_KEY, "down"))).toEqual(unchanged);
    expect(ids(moveAccountGroup(accounts, "投資", "up"))).toEqual(unchanged);
  });

  it("moveAccountGroupTo：整組拖到指定位置；找不到 key 時順序不變", () => {
    expect(ids(moveAccountGroupTo(accounts, UNGROUPED_KEY, 0))).toEqual([
      "loose",
      "cash",
      "card",
      "save",
      "fund",
      "old",
    ]);
    expect(ids(moveAccountGroupTo(accounts, "日常", 99))).toEqual([
      "save",
      "fund",
      "loose",
      "cash",
      "card",
      "old",
    ]);
    expect(ids(moveAccountGroupTo(accounts, "投資", 0))).toEqual(ids(renumberAccounts(accounts)));
  });

  describe("placeSavedAccount", () => {
    const base = renumberAccounts(accounts);

    it("新增：放在該群組最後面，不改群組順序", () => {
      const created = account({ id: "new", sortOrder: 99, group: "日常" });
      const result = placeSavedAccount(base, created);
      expect(ids(result.accounts)).toEqual(["cash", "card", "new", "save", "fund", "loose", "old"]);
      expect(ids(result.toSave).sort()).toEqual(["fund", "loose", "new", "old", "save"].sort());
    });

    it("新群組排在使用中群組的最後", () => {
      const result = placeSavedAccount(base, account({ id: "new", sortOrder: 99, group: "旅遊" }));
      expect(groupActiveAccounts(result.accounts).map((g) => g.key)).toEqual([
        "日常",
        "儲蓄",
        UNGROUPED_KEY,
        "旅遊",
      ]);
    });

    it("換群組：移到新群組最後面；第一組的帳戶換組不會把新群組帶到最前面", () => {
      const cash = base.find((a) => a.id === "cash")!;
      const result = placeSavedAccount(base, { ...cash, group: "儲蓄" });
      expect(groupActiveAccounts(result.accounts).map((g) => [g.key, ids(g.accounts)])).toEqual([
        ["日常", ["card"]],
        ["儲蓄", ["save", "fund", "cash"]],
        [UNGROUPED_KEY, ["loose"]],
      ]);
    });

    it("只改名稱：位置不變，只寫入這個帳戶", () => {
      const card = base.find((a) => a.id === "card")!;
      const result = placeSavedAccount(base, { ...card, name: "改名" });
      expect(ids(result.accounts)).toEqual(ids(base));
      expect(result.toSave).toEqual([{ ...card, name: "改名" }]);
    });

    it("取消封存：回到原群組最後面", () => {
      const old = base.find((a) => a.id === "old")!;
      const result = placeSavedAccount(base, { ...old, archived: false, group: "儲蓄" });
      expect(ids(groupActiveAccounts(result.accounts)[1].accounts)).toEqual([
        "save",
        "fund",
        "old",
      ]);
    });
  });

  it("accountFromDraft：群組名稱正規化，空白為未分組，太長回錯誤", () => {
    const original = account({ id: "a", group: "日常" });
    expect(
      accountFromDraft({ ...draftFromAccount(original), group: "  儲蓄 " }, original).account
        ?.group,
    ).toBe("儲蓄");
    const cleared = accountFromDraft({ ...draftFromAccount(original), group: "  " }, original);
    expect(cleared.account).not.toHaveProperty("group");
    expect(
      accountFromDraft(
        { ...draftFromAccount(), name: "x", group: "字".repeat(21) },
        {
          id: "n",
          sortOrder: 0,
        },
      ).errors?.group,
    ).toBeDefined();
    expect(draftFromAccount(original).group).toBe("日常");
  });
});
