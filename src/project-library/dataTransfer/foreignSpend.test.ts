import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { foreignSpendRate, scaleByAmounts } from "./currency";
import { foreignCurrencyOptions, type ForeignSpendDraft } from "./foreignSpend";
import { assertValidTransaction, LedgerIntegrityError } from "./ledgerIntegrity";
import { draftFromPrefill, prefillFromTransaction } from "./transactionPrefill";
import {
  draftFromTransaction,
  transactionFromDraft,
  type TransactionDraft,
  type TransactionFromDraftContext,
} from "./transactions";

function account(overrides: Partial<Account> & Pick<Account, "id">): Account {
  return {
    name: overrides.id,
    type: "credit",
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
    ...overrides,
  };
}

const accounts = [
  account({ id: "card" }),
  account({ id: "usd", type: "cash", currency: "USD", sortOrder: 1 }),
];
const categories: Category[] = [
  { id: "food", name: "飲食", kind: "expense", archived: false, sortOrder: 0 },
  { id: "fee", name: "手續費", kind: "expense", archived: false, sortOrder: 1 },
  { id: "refund", name: "退稅", kind: "income", archived: false, sortOrder: 0 },
];

const NOW = 1_800_000_000_000;

function ctx(
  base: TransactionFromDraftContext["base"] = { id: "t1", createdAt: 1 },
): TransactionFromDraftContext {
  return { accounts, categories, base, now: NOW, primaryCurrency: "TWD" };
}

function foreign(overrides: Partial<ForeignSpendDraft> = {}): ForeignSpendDraft {
  return {
    currency: "JPY",
    amountInput: "12000",
    feeInput: "",
    feeCurrency: "primary",
    ...overrides,
  };
}

function draft(overrides: Partial<TransactionDraft> = {}): TransactionDraft {
  return {
    type: "expense",
    amountInput: "2600",
    accountId: "card",
    toAccountId: "",
    categoryId: "food",
    date: "2026-12-20",
    time: "",
    note: "",
    feeInput: "",
    feeCategoryId: "",
    rateInput: "",
    toAmountInput: "",
    foreign: foreign(),
    ...overrides,
  };
}

function save(d: TransactionDraft, base?: TransactionFromDraftContext["base"]): Transaction {
  const result = transactionFromDraft(d, ctx(base));
  if (!result.transaction) throw new Error(JSON.stringify(result.errors));
  assertValidTransaction(result.transaction);
  return result.transaction;
}

describe("T16 transactionFromDraft：主幣別帳戶的外幣消費", () => {
  it("沒有手續費：amount 是台幣金額，另存原始幣別與金額", () => {
    const tx = save(draft());
    expect(tx).toMatchObject({ amount: 2600, originalCurrency: "JPY", originalAmount: 12000 });
    expect(tx).not.toHaveProperty("foreignFee");
    expect(tx).not.toHaveProperty("originalFee");
    expect(tx).not.toHaveProperty("rate");
    expect(tx).not.toHaveProperty("baseAmount");
  });

  it("台幣手續費：併進 amount，存 foreignFee", () => {
    const tx = save(draft({ foreign: foreign({ feeInput: "39" }) }));
    expect(tx).toMatchObject({ amount: 2639, originalAmount: 12000, foreignFee: 39 });
    expect(tx).not.toHaveProperty("originalFee");
  });

  it("外幣手續費：依消費的隱含匯率換成台幣（四捨五入），原始值存 originalFee", () => {
    // 180 × 2580 ÷ 12000 = 38.7 → 39
    const tx = save(
      draft({
        amountInput: "2580",
        foreign: foreign({ feeInput: "180", feeCurrency: "original" }),
      }),
    );
    expect(tx).toMatchObject({ amount: 2619, foreignFee: 39, originalFee: 180 });
  });

  it("外幣手續費 0.5 進位；小到換算成 0 時仍存原始值", () => {
    // 1 × 1 ÷ 2 = 0.5 → 1
    expect(
      save(
        draft({
          amountInput: "1",
          foreign: foreign({ amountInput: "2", feeInput: "1", feeCurrency: "original" }),
        }),
      ),
    ).toMatchObject({ amount: 2, foreignFee: 1, originalFee: 1 });
    // 1 × 1 ÷ 3 ≈ 0.33 → 0
    expect(
      save(
        draft({
          amountInput: "1",
          foreign: foreign({ amountInput: "3", feeInput: "1", feeCurrency: "original" }),
        }),
      ),
    ).toMatchObject({ amount: 1, foreignFee: 0, originalFee: 1 });
  });

  it("小數幣別（USD）照該幣別的小數位數存最小單位", () => {
    const tx = save(
      draft({
        amountInput: "331",
        foreign: foreign({
          currency: "USD",
          amountInput: "10.5",
          feeInput: "0.16",
          feeCurrency: "original",
        }),
      }),
    );
    // 16 × 331 ÷ 1050 ≈ 5.04 → 5
    expect(tx).toMatchObject({ amount: 336, originalAmount: 1050, originalFee: 16, foreignFee: 5 });
  });

  it("收入（例如外幣退稅）也可以記", () => {
    const tx = save(draft({ type: "income", categoryId: "refund" }));
    expect(tx).toMatchObject({ type: "income", amount: 2600, originalAmount: 12000 });
  });

  it("原始金額、台幣金額必填；手續費格式錯誤要提示", () => {
    expect(
      transactionFromDraft(draft({ foreign: foreign({ amountInput: "" }) }), ctx()).errors,
    ).toEqual({ originalAmount: "請輸入JPY金額" });
    expect(transactionFromDraft(draft({ amountInput: "" }), ctx()).errors).toEqual({
      amount: "請輸入TWD金額",
    });
    expect(
      transactionFromDraft(draft({ foreign: foreign({ feeInput: "1.5" }) }), ctx()).errors,
    ).toHaveProperty("foreignFee");
    // 原始幣別沒有小數位數
    expect(
      transactionFromDraft(draft({ foreign: foreign({ amountInput: "12.5" }) }), ctx()).errors,
    ).toHaveProperty("originalAmount");
  });

  it("外幣帳戶、轉帳不記外幣消費", () => {
    const usd = save(draft({ accountId: "usd", amountInput: "10", rateInput: "31" }));
    expect(usd).toMatchObject({ amount: 1000, rate: "31", baseAmount: 310 });
    expect(usd).not.toHaveProperty("originalCurrency");

    const transfer = save(
      draft({ type: "transfer", toAccountId: "usd", toAmountInput: "80", categoryId: "" }),
    );
    expect(transfer.amount).toBe(2600);
    expect(transfer).not.toHaveProperty("originalAmount");
  });

  it("修改：清掉外幣、換到外幣帳戶或改成轉帳時，刪除原本的外幣欄位", () => {
    const original = save(
      draft({ foreign: foreign({ feeInput: "180", feeCurrency: "original" }) }),
    );
    const plain = save(
      { ...draftFromTransaction(original, accounts), foreign: undefined },
      original,
    );
    expect(plain.amount).toBe(2600);
    for (const key of ["originalCurrency", "originalAmount", "foreignFee", "originalFee"]) {
      expect(plain).not.toHaveProperty(key);
    }
    const moved = save(
      {
        ...draftFromTransaction(original, accounts),
        accountId: "usd",
        amountInput: "10",
        rateInput: "31",
      },
      original,
    );
    expect(moved).not.toHaveProperty("originalAmount");
    const transfer = save(
      {
        ...draftFromTransaction(original, accounts),
        type: "transfer",
        toAccountId: "usd",
        toAmountInput: "80",
      },
      original,
    );
    expect(transfer).not.toHaveProperty("foreignFee");
  });

  it("修改台幣金額（對帳）：外幣手續費依新的匯率重新換算", () => {
    const original = save(
      draft({
        amountInput: "2600",
        foreign: foreign({ feeInput: "180", feeCurrency: "original" }),
      }),
    );
    expect(original).toMatchObject({ amount: 2639, foreignFee: 39 });
    const corrected = save(
      { ...draftFromTransaction(original, accounts), amountInput: "2400" },
      original,
    );
    // 180 × 2400 ÷ 12000 = 36
    expect(corrected).toMatchObject({ amount: 2436, foreignFee: 36, originalFee: 180 });
  });
});

describe("T16 還原草稿與複製", () => {
  it("draftFromTransaction：amountInput 是不含手續費的台幣消費，手續費依原本輸入的幣別還原", () => {
    const twdFee = save(draft({ foreign: foreign({ feeInput: "39" }) }));
    expect(draftFromTransaction(twdFee, accounts)).toMatchObject({
      amountInput: "2600",
      foreign: { currency: "JPY", amountInput: "12000", feeInput: "39", feeCurrency: "primary" },
    });
    const jpyFee = save(draft({ foreign: foreign({ feeInput: "180", feeCurrency: "original" }) }));
    expect(draftFromTransaction(jpyFee, accounts)).toMatchObject({
      amountInput: "2600",
      foreign: { feeInput: "180", feeCurrency: "original" },
    });
  });

  it("一般交易的草稿沒有 foreign", () => {
    const plain = save(draft({ foreign: undefined }));
    expect(draftFromTransaction(plain, accounts)).not.toHaveProperty("foreign");
  });

  it("複製一筆：外幣消費整組帶進新草稿；初始值的帳戶是外幣帳戶時當一般收支", () => {
    const tx = save(draft({ foreign: foreign({ feeInput: "180", feeCurrency: "original" }) }));
    const prefill = prefillFromTransaction(tx);
    expect(prefill).toMatchObject({
      amount: 2639,
      originalCurrency: "JPY",
      foreignFee: 39,
      originalFee: 180,
    });
    const copied = draftFromPrefill(prefill, accounts, categories, { primaryCurrency: "TWD" });
    expect(copied).toMatchObject({
      amountInput: "2600",
      foreign: { currency: "JPY", amountInput: "12000", feeInput: "180", feeCurrency: "original" },
    });
    const toUsd = draftFromPrefill({ ...prefill, accountId: "usd" }, accounts, categories, {
      primaryCurrency: "TWD",
    });
    expect(toUsd.foreign).toBeUndefined();
  });
});

describe("T16 資料檢查", () => {
  const base = { id: "x", amount: 2639, time: undefined };
  it.each([
    [{ originalCurrency: "JPY" }, "同時存在"],
    [{ originalAmount: 12000 }, "同時存在"],
    [{ originalCurrency: "JPY", originalAmount: 0 }, "大於 0"],
    [{ originalCurrency: "JPY", originalAmount: 1.5 }, "整數"],
    [{ originalCurrency: "JPY", originalAmount: 12000, foreignFee: 2639 }, "小於交易金額"],
    [{ originalCurrency: "JPY", originalAmount: 12000, foreignFee: -1 }, "小於交易金額"],
    [{ foreignFee: 39 }, "沒有原始金額"],
    [{ originalCurrency: "JPY", originalAmount: 12000, originalFee: 180 }, "換算後"],
  ])("%j → %s", (fields, message) => {
    expect(() => assertValidTransaction({ ...base, ...fields })).toThrow(LedgerIntegrityError);
    expect(() => assertValidTransaction({ ...base, ...fields })).toThrow(message);
  });

  it("合法的外幣消費通過", () => {
    expect(() =>
      assertValidTransaction({
        ...base,
        originalCurrency: "JPY",
        originalAmount: 12000,
        foreignFee: 39,
        originalFee: 180,
      }),
    ).not.toThrow();
  });
});

describe("T16 currency.ts", () => {
  it.each([
    [180, 12000, 2580, 39], // 38.7
    [30, 12000, 2500, 6], // 6.25
    [1, 2, 1, 1], // 0.5 進位
    [0, 12000, 2580, 0],
  ])("scaleByAmounts(%d, %d, %d) = %d", (value, from, to, expected) => {
    expect(scaleByAmounts(value, from, to)).toBe(expected);
  });

  it("scaleByAmounts：分母 ≤ 0 或負數回 null", () => {
    expect(scaleByAmounts(1, 0, 1)).toBeNull();
    expect(scaleByAmounts(-1, 1, 1)).toBeNull();
  });

  it("foreignSpendRate：不含手續費的台幣消費 ÷ 原始金額", () => {
    expect(
      foreignSpendRate(
        { amount: 2619, originalCurrency: "JPY", originalAmount: 12000, foreignFee: 39 },
        "TWD",
      ),
    ).toBe("0.215");
    expect(
      foreignSpendRate({ amount: 331, originalCurrency: "USD", originalAmount: 1050 }, "TWD"),
    ).toBe("31.52381");
    expect(foreignSpendRate({ amount: 100 }, "TWD")).toBeNull();
  });
});

describe("T16 foreignCurrencyOptions", () => {
  it("最近用過的在前，再來是帳戶的外幣與常用外幣；不含主幣別、不重複", () => {
    const options = foreignCurrencyOptions(
      ["KRW", undefined, "TWD"],
      [{ currency: "TWD" }, { currency: "USD" }, { currency: "KRW" }],
      "TWD",
    );
    expect(options.slice(0, 3)).toEqual(["KRW", "USD", "JPY"]);
    expect(options).not.toContain("TWD");
    expect(new Set(options).size).toBe(options.length);
  });
});
