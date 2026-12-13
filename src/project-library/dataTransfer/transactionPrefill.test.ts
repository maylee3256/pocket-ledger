import { describe, expect, it } from "vitest";
import type {
  Account,
  Category,
  Transaction,
  TransactionPrefill,
  TransactionTemplate,
} from "../interface/ledger";
import {
  draftFromPrefill,
  prefillFromDraft,
  prefillFromTransaction,
  sanitizePrefill,
  suggestTemplateName,
  validateTemplateName,
} from "./transactionPrefill";
import { transactionFromDraft } from "./transactions";

const account = (o: Partial<Account> & Pick<Account, "id">): Account => ({
  name: o.id,
  type: "cash",
  currency: "TWD",
  initialBalance: 0,
  archived: false,
  sortOrder: 0,
  ...o,
});
const accounts = [
  account({ id: "cash", sortOrder: 0 }),
  account({ id: "bank", sortOrder: 1 }),
  account({ id: "usd", currency: "USD", sortOrder: 2 }),
  account({ id: "old", archived: true, sortOrder: 3 }),
];
const category = (o: Partial<Category> & Pick<Category, "id">): Category => ({
  name: o.id,
  kind: "expense",
  archived: false,
  sortOrder: 0,
  ...o,
});
const categories = [
  category({ id: "food" }),
  category({ id: "lunch", parentId: "food" }),
  category({ id: "hobby", archived: true }),
  category({ id: "fee" }),
  category({ id: "salary", kind: "income" }),
];
// 2026-12-13 08:05（當地時間）
const now = new Date(2026, 11, 13, 8, 5);
const opts = { now, primaryCurrency: "TWD", rateFor: (c: string) => (c === "USD" ? "31.5" : "") };

describe("draftFromPrefill（T09 範本帶入、T10 複製一筆）", () => {
  it("日期今天、時間現在；金額、帳戶、分類、專案、標籤、備註帶入", () => {
    const draft = draftFromPrefill(
      {
        type: "expense",
        amount: 60,
        accountId: "bank",
        categoryId: "lunch",
        projectId: "trip",
        tagIds: ["t1"],
        note: "早餐",
      },
      accounts,
      categories,
      opts,
    );
    expect(draft).toMatchObject({
      type: "expense",
      date: "2026-12-13",
      time: "08:05",
      amountInput: "60",
      accountId: "bank",
      categoryId: "lunch",
      projectId: "trip",
      tagIds: ["t1"],
      note: "早餐",
      rateInput: "",
    });
  });

  it("沒有金額時留空；外幣帳戶帶同幣別上一次的匯率、金額依幣別小數", () => {
    expect(draftFromPrefill({ type: "expense" }, accounts, categories, opts).amountInput).toBe("");
    const usd = draftFromPrefill(
      { type: "expense", amount: 1250, accountId: "usd" },
      accounts,
      categories,
      opts,
    );
    expect(usd).toMatchObject({ amountInput: "12.5", rateInput: "31.5" });
  });

  it("封存或不存在的帳戶改用上一次的帳戶；封存或 kind 不符的分類留空", () => {
    const draft = draftFromPrefill(
      { type: "expense", accountId: "old", categoryId: "hobby" },
      accounts,
      categories,
      { ...opts, preferredAccountId: "bank" },
    );
    expect(draft).toMatchObject({ accountId: "bank", categoryId: "" });
    expect(
      draftFromPrefill({ type: "income", categoryId: "food" }, accounts, categories, opts)
        .categoryId,
    ).toBe("");
  });

  it("轉帳：轉入帳戶、跨幣別轉入金額、手續費與其分類", () => {
    const draft = draftFromPrefill(
      {
        type: "transfer",
        amount: 3150,
        accountId: "cash",
        toAccountId: "usd",
        toAmount: 10000,
        fee: { amount: 15, categoryId: "fee" },
        categoryId: "food",
      },
      accounts,
      categories,
      opts,
    );
    expect(draft).toMatchObject({
      type: "transfer",
      accountId: "cash",
      toAccountId: "usd",
      toAmountInput: "100",
      feeInput: "15",
      feeCategoryId: "fee",
      categoryId: "",
    });
    // 轉入跟轉出相同時換成另一個帳戶
    expect(
      draftFromPrefill(
        { type: "transfer", accountId: "cash", toAccountId: "cash" },
        accounts,
        categories,
        opts,
      ).toAccountId,
    ).toBe("bank");
  });

  it("複製一筆再存檔：除了 id、日期、時間、建立時間，內容跟原交易相同（含手續費）", () => {
    const original: Transaction = {
      id: "x",
      type: "transfer",
      amount: 500,
      accountId: "cash",
      toAccountId: "bank",
      projectId: "trip",
      tagIds: ["t1", "t2"],
      note: "繳卡費",
      date: "2026-01-01",
      time: "21:00",
      createdAt: 1,
      updatedAt: 1,
    };
    const fee: Transaction = {
      id: "x-fee",
      type: "expense",
      amount: 15,
      accountId: "cash",
      categoryId: "fee",
      feeForTransferId: "x",
      date: "2026-01-01",
      createdAt: 1,
      updatedAt: 1,
    };
    const prefill = prefillFromTransaction(original, fee);
    const draft = draftFromPrefill(prefill, accounts, categories, opts);
    const result = transactionFromDraft(draft, {
      accounts,
      categories,
      base: { id: "new", createdAt: 99 },
      now: 99,
    });
    expect(result.transaction).toEqual({
      ...original,
      id: "new",
      date: "2026-12-13",
      time: "08:05",
      createdAt: 99,
      updatedAt: 99,
    });
    expect(result.fee).toMatchObject({
      id: "new-fee",
      amount: 15,
      categoryId: "fee",
      feeForTransferId: "new",
      date: "2026-12-13",
      projectId: "trip",
      tagIds: ["t1", "t2"],
    });
  });
});

describe("prefillFromTransaction", () => {
  it("不帶 id、日期、時間、匯率；收支不帶轉帳欄位", () => {
    const prefill = prefillFromTransaction({
      id: "x",
      type: "expense",
      amount: 1250,
      accountId: "usd",
      categoryId: "lunch",
      rate: "31.5",
      baseAmount: 394,
      date: "2026-01-01",
      time: "12:00",
      createdAt: 1,
      updatedAt: 1,
    });
    expect(prefill).toEqual({
      type: "expense",
      amount: 1250,
      accountId: "usd",
      categoryId: "lunch",
    });
  });
});

describe("sanitizePrefill", () => {
  it("拿掉封存或不存在的專案、已刪除的標籤；不改動輸入", () => {
    const prefill: TransactionPrefill = {
      type: "expense",
      projectId: "done",
      tagIds: ["gone", "keep"],
    };
    const refs = {
      projects: [{ id: "done", name: "x", archived: true }],
      tags: [{ id: "keep", name: "k", sortOrder: 0 }],
    };
    expect(sanitizePrefill(prefill, refs)).toEqual({ type: "expense", tagIds: ["keep"] });
    expect(sanitizePrefill({ type: "expense", tagIds: ["gone"] }, refs)).toEqual({
      type: "expense",
    });
    expect(prefill.tagIds).toEqual(["gone", "keep"]);
  });
});

describe("prefillFromDraft（存成範本）", () => {
  const base = draftFromPrefill({ type: "expense" }, accounts, categories, opts);

  it("不含日期、時間、匯率；空白欄位不存", () => {
    expect(prefillFromDraft({ ...base, accountId: "cash" }, accounts)).toEqual({
      prefill: { type: "expense", accountId: "cash" },
    });
    expect(
      prefillFromDraft(
        {
          ...base,
          amountInput: "50+10",
          accountId: "usd",
          rateInput: "31",
          categoryId: "lunch",
          tagIds: ["a", "a"],
          note: " 早餐 ",
        },
        accounts,
      ),
    ).toEqual({
      prefill: {
        type: "expense",
        amount: 6000,
        accountId: "usd",
        categoryId: "lunch",
        tagIds: ["a"],
        note: "早餐",
      },
    });
  });

  it("轉帳存轉入帳戶、跨幣別轉入金額、手續費；金額算式錯誤回錯誤", () => {
    expect(
      prefillFromDraft(
        {
          ...base,
          type: "transfer",
          amountInput: "3150",
          accountId: "cash",
          toAccountId: "usd",
          toAmountInput: "100",
          feeInput: "15",
          feeCategoryId: "fee",
          categoryId: "food",
        },
        accounts,
      ),
    ).toEqual({
      prefill: {
        type: "transfer",
        amount: 3150,
        accountId: "cash",
        toAccountId: "usd",
        toAmount: 10000,
        fee: { amount: 15, categoryId: "fee" },
      },
    });
    expect(prefillFromDraft({ ...base, amountInput: "10÷0" }, accounts)).toEqual({
      error: "金額無法計算，請修正或清空",
    });
  });
});

describe("範本名稱", () => {
  const templates: TransactionTemplate[] = [
    { id: "a", name: "Breakfast", sortOrder: 0, createdAt: 0, prefill: { type: "expense" } },
  ];

  it("空白、太長、不分大小寫重複不合法；改名時跟自己同名可以", () => {
    expect(validateTemplateName(" ", templates)).toMatch(/請輸入/);
    expect(validateTemplateName("字".repeat(21), templates)).toMatch(/最多/);
    expect(validateTemplateName("breakfast", templates)).toMatch(/已經有/);
    expect(validateTemplateName("breakfast", templates, "a")).toBeNull();
  });

  it("預設名稱：備註 > 分類名稱 > 類型", () => {
    expect(
      suggestTemplateName({ type: "expense", note: "早餐", categoryId: "food" }, categories),
    ).toBe("早餐");
    expect(suggestTemplateName({ type: "expense", categoryId: "lunch" }, categories)).toBe("lunch");
    expect(suggestTemplateName({ type: "transfer" }, categories)).toBe("轉帳");
  });
});
