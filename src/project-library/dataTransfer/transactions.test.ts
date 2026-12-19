import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { DEFAULT_FEE_CATEGORY_ID } from "./defaultLedgerData";
import { assertValidTransaction } from "./ledgerIntegrity";
import {
  changeDraftType,
  defaultFeeCategoryId,
  draftFromTransaction,
  findTransferFee,
  isValidISODate,
  newTransactionDraft,
  sumIncomeExpense,
  transactionAccountOptions,
  transactionCategoryOptions,
  transactionFromDraft,
  TRANSFER_FEE_NOTE,
  type TransactionDraft,
  type TransactionFromDraftContext,
} from "./transactions";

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

function category(overrides: Partial<Category> & Pick<Category, "id">): Category {
  return { name: overrides.id, kind: "expense", archived: false, sortOrder: 0, ...overrides };
}

const accounts = [
  account({ id: "cash", sortOrder: 0 }),
  account({ id: "bank", type: "bank", sortOrder: 1 }),
  account({ id: "usd", currency: "USD", sortOrder: 2 }),
  account({ id: "old", archived: true, sortOrder: 3 }),
];

const categories = [
  category({ id: "food", sortOrder: 0 }),
  category({ id: "lunch", parentId: "food", sortOrder: 0 }),
  category({ id: "dinner", parentId: "food", sortOrder: 1, archived: true }),
  category({ id: "hobby", sortOrder: 1, archived: true }),
  category({ id: "hobby-game", parentId: "hobby", sortOrder: 0 }),
  category({ id: "salary", kind: "income", sortOrder: 0 }),
];

const NOW = 1_800_000_000_000;

function ctx(base: TransactionFromDraftContext["base"] = { id: "t1", createdAt: 1 }) {
  return { accounts, categories, base, now: NOW };
}

function draft(overrides: Partial<TransactionDraft> = {}): TransactionDraft {
  return {
    type: "expense",
    amountInput: "120",
    accountId: "cash",
    toAccountId: "",
    categoryId: "lunch",
    date: "2026-12-12",
    time: "",
    note: "",
    feeInput: "",
    feeCategoryId: "",
    rateInput: "",
    toAmountInput: "",
    ...overrides,
  };
}

describe("transactionFromDraft：支出與收入", () => {
  it("建立支出，金額存整數", () => {
    const { transaction } = transactionFromDraft(draft({ note: "  便當 " }), ctx());
    expect(transaction).toEqual({
      id: "t1",
      type: "expense",
      amount: 120,
      accountId: "cash",
      categoryId: "lunch",
      date: "2026-12-12",
      note: "便當",
      createdAt: 1,
      updatedAt: NOW,
    });
    expect(() => assertValidTransaction(transaction!)).not.toThrow();
  });

  it("USD 帳戶存分", () => {
    const { transaction } = transactionFromDraft(
      draft({ accountId: "usd", amountInput: "19.99", rateInput: "31.5" }),
      ctx(),
    );
    expect(transaction?.amount).toBe(1999);
  });

  it("沒有子分類的主分類可以直接選；有子分類的主分類不行，要選子分類", () => {
    const { transaction } = transactionFromDraft(
      draft({ type: "income", categoryId: "salary", amountInput: "100" }),
      ctx(),
    );
    expect(transaction?.categoryId).toBe("salary");
    expect(transactionFromDraft(draft({ categoryId: "food" }), ctx()).errors?.categoryId).toBe(
      "這個分類底下有子分類，請選擇子分類",
    );
  });

  it("建立收入", () => {
    const { transaction } = transactionFromDraft(
      draft({ type: "income", categoryId: "salary", amountInput: "50000" }),
      ctx(),
    );
    expect(transaction).toMatchObject({ type: "income", amount: 50000, categoryId: "salary" });
    expect(transaction).not.toHaveProperty("toAccountId");
  });

  it("收支必須有分類，且 kind 要相符", () => {
    expect(transactionFromDraft(draft({ categoryId: "" }), ctx()).errors?.categoryId).toBe(
      "請選擇分類",
    );
    expect(
      transactionFromDraft(draft({ type: "income", categoryId: "lunch" }), ctx()).errors
        ?.categoryId,
    ).toBe("請選擇分類");
  });

  it("不能選已封存的分類，主分類封存時子分類也不能選", () => {
    expect(transactionFromDraft(draft({ categoryId: "dinner" }), ctx()).errors?.categoryId).toMatch(
      /封存/,
    );
    expect(
      transactionFromDraft(draft({ categoryId: "hobby-game" }), ctx()).errors?.categoryId,
    ).toMatch(/封存/);
  });

  it("不能選已封存或不存在的帳戶", () => {
    expect(transactionFromDraft(draft({ accountId: "old" }), ctx()).errors?.accountId).toBe(
      "請選擇帳戶",
    );
    expect(transactionFromDraft(draft({ accountId: "nope" }), ctx()).errors?.accountId).toBe(
      "請選擇帳戶",
    );
  });

  it("金額必須是正數，小數位數依幣別", () => {
    expect(transactionFromDraft(draft({ amountInput: "" }), ctx()).errors?.amount).toBe(
      "請輸入金額",
    );
    expect(transactionFromDraft(draft({ amountInput: "0" }), ctx()).errors?.amount).toBe(
      "請輸入金額",
    );
    expect(transactionFromDraft(draft({ amountInput: "1.5" }), ctx()).errors?.amount).toBe(
      "TWD 只能輸入整數",
    );
    expect(
      transactionFromDraft(draft({ accountId: "usd", amountInput: "1.005" }), ctx()).errors?.amount,
    ).toBe("USD 最多 2 位小數");
  });

  it("T02：金額是算式時先算出結果，除不盡依幣別四捨五入", () => {
    expect(transactionFromDraft(draft({ amountInput: "100/3" }), ctx()).transaction?.amount).toBe(
      33,
    );
    expect(
      transactionFromDraft(draft({ accountId: "usd", amountInput: "10/3", rateInput: "30" }), ctx())
        .transaction?.amount,
    ).toBe(333);
    expect(
      transactionFromDraft(draft({ amountInput: "120+35*2" }), ctx()).transaction?.amount,
    ).toBe(190);
  });

  it("T02：除以 0、結果 ≤ 0、超過上限都不產生交易", () => {
    const amountError = (amountInput: string) => {
      const result = transactionFromDraft(draft({ amountInput }), ctx());
      expect(result.transaction).toBeUndefined();
      return result.errors?.amount;
    };
    expect(amountError("100/0")).toBe("不能除以 0");
    expect(amountError("50-80")).toBe("金額必須大於 0");
    expect(amountError("1/3")).toBe("金額必須大於 0");
    expect(amountError("999999999999*999999999999")).toBe("金額太大，超過可記錄的上限");
  });

  it("日期必須存在", () => {
    expect(transactionFromDraft(draft({ date: "2026-02-30" }), ctx()).errors?.date).toBeDefined();
    expect(transactionFromDraft(draft({ date: "" }), ctx()).errors?.date).toBeDefined();
    expect(isValidISODate("2028-02-29")).toBe(true);
  });

  it("空白備註不存欄位", () => {
    const { transaction } = transactionFromDraft(draft({ note: "   " }), ctx());
    expect(transaction).not.toHaveProperty("note");
  });

  it("備註太長擋下", () => {
    expect(
      transactionFromDraft(draft({ note: "字".repeat(101) }), ctx()).errors?.note,
    ).toBeDefined();
  });
});

describe("transactionFromDraft：轉帳", () => {
  const transfer = (overrides: Partial<TransactionDraft> = {}) =>
    draft({ type: "transfer", accountId: "cash", toAccountId: "bank", ...overrides });

  it("轉帳不帶分類", () => {
    const { transaction } = transactionFromDraft(transfer({ categoryId: "lunch" }), ctx());
    expect(transaction).toMatchObject({
      type: "transfer",
      amount: 120,
      accountId: "cash",
      toAccountId: "bank",
    });
    expect(transaction).not.toHaveProperty("categoryId");
  });

  it("轉出與轉入不可相同", () => {
    expect(transactionFromDraft(transfer({ toAccountId: "cash" }), ctx()).errors?.toAccountId).toBe(
      "轉出與轉入帳戶不可相同",
    );
  });

  it("必須選轉入帳戶，且不能是已封存帳戶", () => {
    expect(transactionFromDraft(transfer({ toAccountId: "" }), ctx()).errors?.toAccountId).toBe(
      "請選擇轉入帳戶",
    );
    expect(transactionFromDraft(transfer({ toAccountId: "old" }), ctx()).errors?.toAccountId).toBe(
      "請選擇轉入帳戶",
    );
  });

  it("T13 跨幣別轉帳要輸入轉入金額，存成 toAmount（轉入帳戶幣別）", () => {
    expect(transactionFromDraft(transfer({ toAccountId: "usd" }), ctx()).errors?.toAmount).toBe(
      "請輸入轉入金額（USD）",
    );
    const { transaction } = transactionFromDraft(
      transfer({ toAccountId: "usd", amountInput: "3150", toAmountInput: "100.5" }),
      ctx(),
    );
    expect(transaction).toMatchObject({ amount: 3150, toAccountId: "usd", toAmount: 10050 });
    // 轉帳不計入收支：不存匯率與主幣別金額
    expect(transaction).not.toHaveProperty("rate");
    expect(transaction).not.toHaveProperty("baseAmount");
  });
});

describe("transactionFromDraft：修改既有交易", () => {
  const existing: Transaction = {
    id: "t9",
    type: "expense",
    amount: 80,
    accountId: "old",
    categoryId: "dinner",
    projectId: "trip",
    date: "2026-11-01",
    note: "舊備註",
    createdAt: 100,
    updatedAt: 100,
  };

  it("原本的帳戶、分類已封存仍可存，保留 id、createdAt 與其他欄位", () => {
    const d = draftFromTransaction(existing, accounts);
    const { transaction } = transactionFromDraft({ ...d, note: "" }, ctx(existing));
    expect(transaction).toEqual({
      id: "t9",
      type: "expense",
      amount: 80,
      accountId: "old",
      categoryId: "dinner",
      projectId: "trip",
      date: "2026-11-01",
      createdAt: 100,
      updatedAt: NOW,
    });
  });

  it("舊交易原本記在有子分類的主分類上，沒換分類時照樣可存", () => {
    const legacy: Transaction = { ...existing, categoryId: "food" };
    const d = draftFromTransaction(legacy, accounts);
    expect(transactionFromDraft(d, ctx(legacy)).transaction?.categoryId).toBe("food");
    expect(transactionFromDraft(d, ctx(existing)).errors?.categoryId).toBe(
      "這個分類底下有子分類，請選擇子分類",
    );
  });

  it("改成轉帳時清掉分類；改回收支時清掉轉入帳戶", () => {
    const toTransfer = transactionFromDraft(
      draft({ type: "transfer", accountId: "cash", toAccountId: "bank" }),
      ctx(existing),
    ).transaction!;
    expect(toTransfer).not.toHaveProperty("categoryId");

    const back = transactionFromDraft(draft(), ctx(toTransfer)).transaction!;
    expect(back).not.toHaveProperty("toAccountId");
    expect(back.categoryId).toBe("lunch");
  });

  it("draftFromTransaction 依幣別換回鍵盤字串", () => {
    const usdTx: Transaction = { ...existing, accountId: "usd", amount: 1250 };
    expect(draftFromTransaction(usdTx, accounts).amountInput).toBe("12.5");
  });
});

describe("T05 時間", () => {
  it("有填時間就存 HH:mm", () => {
    const { transaction } = transactionFromDraft(draft({ time: "08:05" }), ctx());
    expect(transaction?.time).toBe("08:05");
    expect(() => assertValidTransaction(transaction!)).not.toThrow();
  });

  it("空白時不存 time 欄位", () => {
    const { transaction } = transactionFromDraft(draft({ time: "" }), ctx());
    expect(transaction).not.toHaveProperty("time");
  });

  it("修改時清空時間會刪掉原本的 time", () => {
    const base: Transaction = {
      id: "t9",
      type: "expense",
      amount: 50,
      accountId: "cash",
      categoryId: "lunch",
      date: "2026-12-01",
      time: "12:30",
      createdAt: 1,
      updatedAt: 1,
    };
    const cleared = transactionFromDraft(
      { ...draftFromTransaction(base, accounts), time: "" },
      ctx(base),
    );
    expect(cleared.transaction).not.toHaveProperty("time");
  });

  it("格式不對時回錯誤", () => {
    for (const time of ["9:05", "24:00", "12:60", "12:5", "noon"]) {
      expect(transactionFromDraft(draft({ time }), ctx()).errors?.time).toBe("時間格式不正確");
    }
    expect(transactionFromDraft(draft({ time: "23:59" }), ctx()).transaction?.time).toBe("23:59");
    expect(transactionFromDraft(draft({ time: "00:00" }), ctx()).transaction?.time).toBe("00:00");
  });

  it("draftFromTransaction 帶回時間；舊資料沒有時間就是空白，不補現在時間", () => {
    const old: Transaction = {
      id: "old-tx",
      type: "expense",
      amount: 50,
      accountId: "cash",
      categoryId: "lunch",
      date: "2026-01-01",
      createdAt: 1,
      updatedAt: 1,
    };
    expect(draftFromTransaction(old, accounts).time).toBe("");
    expect(draftFromTransaction({ ...old, time: "07:45" }, accounts).time).toBe("07:45");
    // 舊資料原樣再存一次，仍然沒有 time
    const resaved = transactionFromDraft(draftFromTransaction(old, accounts), ctx(old));
    expect(resaved.transaction).not.toHaveProperty("time");
  });

  it("新增草稿預設現在的當地時間", () => {
    const now = new Date(2026, 11, 12, 9, 7);
    expect(newTransactionDraft(accounts, { now })).toMatchObject({
      date: "2026-12-12",
      time: "09:07",
    });
    expect(newTransactionDraft(accounts, { now, time: "" }).time).toBe("");
  });
});

describe("新增草稿與切換類型", () => {
  it("預設第一個可選帳戶、轉入為第二個帳戶，日期為今天", () => {
    expect(newTransactionDraft(accounts, { today: "2026-12-12" })).toMatchObject({
      type: "expense",
      accountId: "cash",
      toAccountId: "bank",
      date: "2026-12-12",
    });
  });

  it("優先選上一次用的帳戶；已封存時改用第一個", () => {
    expect(newTransactionDraft(accounts, { preferredAccountId: "bank" })).toMatchObject({
      accountId: "bank",
      toAccountId: "cash",
    });
    expect(newTransactionDraft(accounts, { preferredAccountId: "old" }).accountId).toBe("cash");
  });

  it("沒有帳戶時帳戶為空", () => {
    expect(newTransactionDraft([]).accountId).toBe("");
  });

  it("切換 kind 時清掉不相符的分類", () => {
    const d = changeDraftType(draft(), "income", accounts, categories);
    expect(d.categoryId).toBe("");
    expect(changeDraftType(draft(), "expense", accounts, categories).categoryId).toBe("lunch");
  });

  it("切到轉帳時避免轉出、轉入相同", () => {
    const d = changeDraftType(draft({ toAccountId: "cash" }), "transfer", accounts, categories);
    expect(d.toAccountId).toBe("bank");
  });
});

describe("可選的帳戶與分類", () => {
  it("排除封存帳戶，keepIds 的帳戶仍保留", () => {
    expect(transactionAccountOptions(accounts).map((a) => a.id)).toEqual(["cash", "bank", "usd"]);
    expect(transactionAccountOptions(accounts, ["old"]).map((a) => a.id)).toContain("old");
  });

  it("兩層分類排除封存，keepId 連同主分類一起保留", () => {
    const tree = transactionCategoryOptions(categories, "expense");
    expect(tree.map((n) => n.category.id)).toEqual(["food"]);
    expect(tree[0].children.map((c) => c.id)).toEqual(["lunch"]);

    const kept = transactionCategoryOptions(categories, "expense", "hobby-game");
    expect(kept.map((n) => n.category.id)).toEqual(["food", "hobby"]);
    expect(kept[1].children.map((c) => c.id)).toEqual(["hobby-game"]);

    const keptChild = transactionCategoryOptions(categories, "expense", "dinner");
    expect(keptChild[0].children.map((c) => c.id)).toEqual(["lunch", "dinner"]);
  });

  it("依 kind 分開", () => {
    expect(transactionCategoryOptions(categories, "income").map((n) => n.category.id)).toEqual([
      "salary",
    ]);
  });
});

describe("sumIncomeExpense", () => {
  const tx = (overrides: Partial<Transaction>): Transaction => ({
    id: Math.random().toString(),
    type: "expense",
    amount: 0,
    accountId: "cash",
    date: "2026-12-12",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  });

  it("轉帳不計入收支", () => {
    expect(
      sumIncomeExpense([
        tx({ type: "income", amount: 50000 }),
        tx({ type: "expense", amount: 120 }),
        tx({ type: "expense", amount: 80 }),
        tx({ type: "transfer", amount: 10000, toAccountId: "bank" }),
      ]),
    ).toEqual({ income: 50000, expense: 200, net: 49800 });
  });

  it("沒有交易時都是 0", () => {
    expect(sumIncomeExpense([])).toEqual({ income: 0, expense: 0, net: 0 });
  });

  it("只有轉帳時收支都是 0", () => {
    expect(sumIncomeExpense([tx({ type: "transfer", amount: 999, toAccountId: "bank" })])).toEqual({
      income: 0,
      expense: 0,
      net: 0,
    });
  });
});

describe("T03 轉帳手續費", () => {
  const feeCategories = [
    ...categories,
    category({ id: DEFAULT_FEE_CATEGORY_ID, name: "手續費", parentId: "food", sortOrder: 9 }),
  ];
  const feeCtx = (
    overrides: Partial<TransactionFromDraftContext> = {},
  ): TransactionFromDraftContext => ({
    ...ctx({ id: "x1", createdAt: 5 }),
    categories: feeCategories,
    ...overrides,
  });
  const transfer = (overrides: Partial<TransactionDraft> = {}) =>
    draft({
      type: "transfer",
      accountId: "bank",
      toAccountId: "cash",
      categoryId: "",
      amountInput: "1000",
      feeInput: "15",
      time: "10:30",
      ...overrides,
    });

  it("有手續費時另外產生一筆轉出帳戶的支出，關聯到轉帳", () => {
    const result = transactionFromDraft(transfer(), feeCtx());
    expect(result.transaction).toMatchObject({ type: "transfer", amount: 1000, accountId: "bank" });
    expect(result.fee).toEqual({
      id: "x1-fee",
      type: "expense",
      amount: 15,
      accountId: "bank",
      categoryId: DEFAULT_FEE_CATEGORY_ID,
      date: "2026-12-12",
      time: "10:30",
      note: TRANSFER_FEE_NOTE,
      feeForTransferId: "x1",
      createdAt: 5,
      updatedAt: NOW,
    });
    expect(result.deleteIds).toEqual([]);
    expect(() => assertValidTransaction(result.fee!)).not.toThrow();
  });

  it("轉帳本身的金額不含手續費；轉帳沒填時間時手續費也沒有", () => {
    const result = transactionFromDraft(transfer({ time: "" }), feeCtx());
    expect(result.transaction?.amount).toBe(1000);
    expect(result.fee).not.toHaveProperty("time");
  });

  it("手續費空白或 0 時不產生支出", () => {
    const usd = [...accounts, account({ id: "usd2", currency: "USD" })];
    for (const feeInput of ["", "0", "0.00", "0."]) {
      const result = transactionFromDraft(
        transfer({ feeInput, accountId: "usd", toAccountId: "usd2" }),
        { ...feeCtx(), accounts: usd },
      );
      expect(result.transaction).toBeDefined();
      expect(result.fee).toBeUndefined();
    }
  });

  it("收支不會產生手續費，即使草稿留著手續費", () => {
    const result = transactionFromDraft(
      transfer({ type: "expense", categoryId: "lunch", toAccountId: "" }),
      feeCtx(),
    );
    expect(result.fee).toBeUndefined();
  });

  it("手續費依轉出帳戶幣別存最小單位，可以是算式並四捨五入", () => {
    const usd = [...accounts, account({ id: "usd2", currency: "USD" })];
    const result = transactionFromDraft(
      transfer({
        accountId: "usd",
        toAccountId: "usd2",
        amountInput: "100",
        feeInput: "10/3",
        rateInput: "31.5",
      }),
      { ...feeCtx(), accounts: usd },
    );
    expect(result.transaction?.amount).toBe(10000);
    expect(result.fee?.amount).toBe(333);
  });

  it("手續費格式錯誤或除以 0 時整筆不存", () => {
    const bad = transactionFromDraft(transfer({ feeInput: "15/0" }), feeCtx());
    expect(bad.transaction).toBeUndefined();
    expect(bad.errors?.fee).toBe("手續費：不能除以 0");
    expect(transactionFromDraft(transfer({ feeInput: "1.5" }), feeCtx()).errors?.fee).toBe(
      "手續費：TWD 只能輸入整數",
    );
  });

  it("預設分類：F04 的手續費分類 → 名稱叫「手續費」的支出分類 → 沒有就要求選", () => {
    expect(defaultFeeCategoryId(feeCategories)).toBe(DEFAULT_FEE_CATEGORY_ID);
    const legacy = [...categories, category({ id: "my-fee", name: " 手續費 " })];
    expect(defaultFeeCategoryId(legacy)).toBe("my-fee");
    // 封存的、收入分類的不算
    expect(
      defaultFeeCategoryId([
        ...categories,
        category({ id: "archived-fee", name: "手續費", archived: true }),
        category({ id: "income-fee", name: "手續費", kind: "income" }),
      ]),
    ).toBe("");
    // 主分類封存 → 子分類視為封存
    expect(
      defaultFeeCategoryId([
        ...categories,
        category({ id: DEFAULT_FEE_CATEGORY_ID, name: "手續費", parentId: "hobby" }),
      ]),
    ).toBe("");

    const none = transactionFromDraft(transfer(), { ...feeCtx(), categories });
    expect(none.errors?.feeCategoryId).toBe("請選擇手續費的分類");
    const chosen = transactionFromDraft(transfer({ feeCategoryId: "lunch" }), {
      ...feeCtx(),
      categories,
    });
    expect(chosen.fee?.categoryId).toBe("lunch");
  });

  it("手續費分類必須是可選的支出分類", () => {
    expect(
      transactionFromDraft(transfer({ feeCategoryId: "salary" }), feeCtx()).errors?.feeCategoryId,
    ).toBe("請選擇手續費的分類");
    expect(
      transactionFromDraft(transfer({ feeCategoryId: "dinner" }), feeCtx()).errors?.feeCategoryId,
    ).toMatch(/封存/);
  });

  describe("修改（L04）", () => {
    const existingTransfer: Transaction = {
      id: "x1",
      type: "transfer",
      amount: 1000,
      accountId: "bank",
      toAccountId: "cash",
      date: "2026-12-01",
      createdAt: 5,
      updatedAt: 5,
    };
    const existingFee: Transaction = {
      id: "x1-fee",
      type: "expense",
      amount: 15,
      accountId: "bank",
      categoryId: "dinner",
      date: "2026-12-01",
      note: "跨行",
      feeForTransferId: "x1",
      createdAt: 5,
      updatedAt: 5,
    };

    it("findTransferFee 依關聯找到手續費；draftFromTransaction 帶回手續費與分類", () => {
      expect(findTransferFee("x1", [existingTransfer, existingFee])).toBe(existingFee);
      expect(findTransferFee("x1", [existingTransfer])).toBeUndefined();
      const d = draftFromTransaction(existingTransfer, accounts, existingFee);
      expect(d).toMatchObject({ feeInput: "15", feeCategoryId: "dinner" });
      expect(draftFromTransaction(existingTransfer, accounts).feeInput).toBe("");
    });

    it("改手續費：沿用原本的 id、備註與已封存的分類", () => {
      const d = {
        ...draftFromTransaction(existingTransfer, accounts, existingFee),
        feeInput: "30",
      };
      const result = transactionFromDraft(d, feeCtx({ base: existingTransfer, existingFee }));
      expect(result.fee).toMatchObject({
        id: "x1-fee",
        amount: 30,
        categoryId: "dinner",
        note: "跨行",
        createdAt: 5,
      });
      expect(result.deleteIds).toEqual([]);
    });

    it("清掉手續費或改成收支時，舊的手續費要刪除", () => {
      const d = draftFromTransaction(existingTransfer, accounts, existingFee);
      const cleared = transactionFromDraft(
        { ...d, feeInput: "" },
        feeCtx({ base: existingTransfer, existingFee }),
      );
      expect(cleared.fee).toBeUndefined();
      expect(cleared.deleteIds).toEqual(["x1-fee"]);

      const toExpense = transactionFromDraft(
        { ...d, type: "expense", categoryId: "lunch" },
        feeCtx({ base: existingTransfer, existingFee }),
      );
      expect(toExpense.deleteIds).toEqual(["x1-fee"]);
    });

    it("手續費支出被改成收入時拿掉關聯", () => {
      const result = transactionFromDraft(
        { ...draftFromTransaction(existingFee, accounts), type: "income", categoryId: "salary" },
        feeCtx({ base: existingFee }),
      );
      expect(result.transaction).not.toHaveProperty("feeForTransferId");
      const stillExpense = transactionFromDraft(
        { ...draftFromTransaction(existingFee, accounts), categoryId: "lunch" },
        feeCtx({ base: existingFee }),
      );
      expect(stillExpense.transaction?.feeForTransferId).toBe("x1");
    });
  });
});

describe("X04 專案", () => {
  const existing: Transaction = {
    id: "t9",
    type: "expense",
    amount: 80,
    accountId: "cash",
    categoryId: "lunch",
    projectId: "trip",
    date: "2026-11-01",
    createdAt: 100,
    updatedAt: 100,
  };

  it("新增草稿沒有專案；選了就存 projectId，空字串不存", () => {
    expect(newTransactionDraft(accounts).projectId).toBe("");
    expect(transactionFromDraft(draft({ projectId: "trip" }), ctx()).transaction?.projectId).toBe(
      "trip",
    );
    expect(transactionFromDraft(draft({ projectId: "" }), ctx()).transaction).not.toHaveProperty(
      "projectId",
    );
  });

  it("draftFromTransaction 帶回原專案；修改時清空就刪掉、改選就換掉", () => {
    const d = draftFromTransaction(existing, accounts);
    expect(d.projectId).toBe("trip");
    expect(
      transactionFromDraft({ ...d, projectId: "" }, ctx(existing)).transaction,
    ).not.toHaveProperty("projectId");
    expect(
      transactionFromDraft({ ...d, projectId: "home" }, ctx(existing)).transaction?.projectId,
    ).toBe("home");
  });

  it("草稿沒有 projectId 欄位（不認得專案的呼叫端）時沿用原交易的專案", () => {
    const legacy: TransactionDraft = draftFromTransaction(existing, accounts);
    delete legacy.projectId;
    expect(transactionFromDraft(legacy, ctx(existing)).transaction?.projectId).toBe("trip");
  });

  it("轉帳可以標專案；手續費支出跟著轉帳的專案，清掉時一起清", () => {
    const feeCategories = [
      ...categories,
      category({ id: DEFAULT_FEE_CATEGORY_ID, name: "手續費", parentId: "food", sortOrder: 9 }),
    ];
    const c = { ...ctx({ id: "x1", createdAt: 5 }), categories: feeCategories };
    const transfer = draft({
      type: "transfer",
      accountId: "bank",
      toAccountId: "cash",
      categoryId: "",
      feeInput: "15",
      projectId: "trip",
    });
    const withProject = transactionFromDraft(transfer, c);
    expect(withProject.transaction?.projectId).toBe("trip");
    expect(withProject.fee?.projectId).toBe("trip");

    const cleared = transactionFromDraft(
      { ...transfer, projectId: "" },
      { ...c, base: withProject.transaction!, existingFee: withProject.fee },
    );
    expect(cleared.transaction).not.toHaveProperty("projectId");
    expect(cleared.fee).not.toHaveProperty("projectId");
  });
});

describe("T06 標籤", () => {
  const existing: Transaction = {
    id: "t9",
    type: "expense",
    amount: 80,
    accountId: "cash",
    categoryId: "lunch",
    tagIds: ["trip", "work"],
    date: "2026-11-01",
    createdAt: 100,
    updatedAt: 100,
  };

  it("新增草稿沒有標籤；選了就存 tagIds（去重），空陣列不存", () => {
    expect(newTransactionDraft(accounts).tagIds).toEqual([]);
    expect(
      transactionFromDraft(draft({ tagIds: ["a", "b", "a"] }), ctx()).transaction?.tagIds,
    ).toEqual(["a", "b"]);
    expect(transactionFromDraft(draft({ tagIds: [] }), ctx()).transaction).not.toHaveProperty(
      "tagIds",
    );
  });

  it("draftFromTransaction 帶回原標籤（複本）；修改時清空就刪掉；草稿沒有 tagIds 欄位時沿用", () => {
    const d = draftFromTransaction(existing, accounts);
    expect(d.tagIds).toEqual(["trip", "work"]);
    expect(d.tagIds).not.toBe(existing.tagIds);
    expect(
      transactionFromDraft({ ...d, tagIds: [] }, ctx(existing)).transaction,
    ).not.toHaveProperty("tagIds");
    const legacy: TransactionDraft = { ...d };
    delete legacy.tagIds;
    expect(transactionFromDraft(legacy, ctx(existing)).transaction?.tagIds).toEqual([
      "trip",
      "work",
    ]);
  });

  it("轉帳的手續費支出跟著轉帳的標籤", () => {
    const feeCategories = [
      ...categories,
      category({ id: DEFAULT_FEE_CATEGORY_ID, name: "手續費", parentId: "food", sortOrder: 9 }),
    ];
    const c = { ...ctx({ id: "x1", createdAt: 5 }), categories: feeCategories };
    const transfer = draft({
      type: "transfer",
      accountId: "bank",
      toAccountId: "cash",
      categoryId: "",
      feeInput: "15",
      tagIds: ["trip"],
    });
    const result = transactionFromDraft(transfer, c);
    expect(result.fee?.tagIds).toEqual(["trip"]);
    const cleared = transactionFromDraft(
      { ...transfer, tagIds: [] },
      { ...c, base: result.transaction!, existingFee: result.fee },
    );
    expect(cleared.fee).not.toHaveProperty("tagIds");
  });
});
