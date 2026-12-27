import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { accountBalances } from "./balance";
import { describeTransaction } from "./dailyGroups";
import {
  counterpartyHistory,
  counterpartyTransactions,
  DebtRuleError,
  debtCounterpartyOptions,
  debtDraftFromTransaction,
  debtEntryFromDraft,
  debtTransferDelta,
  parseDebtEntryNote,
  clearableDebtEntries,
  clearDebtEntries,
  clearedGroups,
  debtClearingAfterEdit,
  releaseDebtClearing,
  unclearedEntries,
  debtOverpayment,
  debtPaymentAccounts,
  debtStatus,
  debtTotals,
  newCounterparty,
  suggestedDebtActions,
  summarizeDebts,
  validateCounterparty,
  findUnassignedCounterparty,
  UNASSIGNED_COUNTERPARTY,
  type DebtEntryDraft,
} from "./debts";
import { sumIncomeExpense, transactionAccountOptions } from "./transactions";

const account = (o: Partial<Account> & Pick<Account, "id">): Account => ({
  name: o.id,
  type: "bank",
  currency: "TWD",
  initialBalance: 0,
  archived: false,
  sortOrder: 0,
  ...o,
});

const bank = account({ id: "bank", initialBalance: 10000, sortOrder: 0 });
const usdBank = account({ id: "usd-bank", currency: "USD", sortOrder: 1 });
const amy = newCounterparty({ id: "amy", name: " 小美 ", currency: "TWD", sortOrder: 2 });
const bob = newCounterparty({ id: "bob", name: "阿伯", currency: "TWD", sortOrder: 3 });
const accounts = [bank, usdBank, amy, bob];

const draft = (o: Partial<DebtEntryDraft>): DebtEntryDraft => ({
  action: "lend",
  counterpartyId: "amy",
  accountId: "bank",
  amountInput: "1000",
  date: "2026-12-01",
  time: "",
  note: "",
  ...o,
});

let seq = 0;
function entry(o: Partial<DebtEntryDraft>): Transaction {
  const result = debtEntryFromDraft(draft(o), { accounts, id: `t${++seq}`, now: seq });
  if (!result.transaction) throw new Error(JSON.stringify(result.errors));
  return result.transaction;
}

describe("newCounterparty / validateCounterparty", () => {
  it("建立 type debt、初始餘額 0 的帳戶，名稱去空白", () => {
    expect(amy).toMatchObject({ type: "debt", name: "小美", initialBalance: 0, archived: false });
  });

  it("同幣別不可重名（大小寫與空白不計），不同幣別可以", () => {
    expect(() =>
      validateCounterparty({ id: "x", name: "小美", currency: "TWD" }, accounts),
    ).toThrow(DebtRuleError);
    expect(() =>
      validateCounterparty({ id: "x", name: "小美", currency: "USD" }, accounts),
    ).not.toThrow();
    // 改自己的名稱不算重複
    expect(() => validateCounterparty({ ...amy, name: "小美" }, accounts)).not.toThrow();
    // 跟一般帳戶同名沒關係
    expect(() =>
      validateCounterparty({ id: "x", name: "bank", currency: "TWD" }, accounts),
    ).not.toThrow();
  });

  it("名稱必填、有長度上限", () => {
    expect(() => validateCounterparty({ id: "x", name: "  ", currency: "TWD" }, [])).toThrow(
      "請輸入對象名稱",
    );
    expect(() =>
      validateCounterparty({ id: "x", name: "名".repeat(21), currency: "TWD" }, []),
    ).toThrow(DebtRuleError);
  });
});

describe("往來對象不在一般選單", () => {
  it("selectableAccounts、transactionAccountOptions 排除對象；編輯時 keepId 仍顯示", () => {
    expect(selectableAccounts(accounts).map((a) => a.id)).toEqual(["bank", "usd-bank"]);
    expect(selectableAccounts(accounts, "amy").map((a) => a.id)).toContain("amy");
    expect(transactionAccountOptions(accounts).map((a) => a.id)).toEqual(["bank", "usd-bank"]);
    expect(transactionAccountOptions(accounts, ["bank", "amy"]).map((a) => a.id)).toEqual([
      "bank",
      "usd-bank",
      "amy",
    ]);
  });

  it("付款帳戶只列同幣別的一般帳戶", () => {
    expect(debtPaymentAccounts(accounts, amy).map((a) => a.id)).toEqual(["bank"]);
  });
});

describe("debtEntryFromDraft", () => {
  it("代墊、還款：一般帳戶 → 對象；借入、收款：對象 → 一般帳戶", () => {
    expect(entry({ action: "lend" })).toMatchObject({
      type: "transfer",
      accountId: "bank",
      toAccountId: "amy",
      amount: 1000,
      note: "代墊",
    });
    expect(entry({ action: "repay" })).toMatchObject({ accountId: "bank", toAccountId: "amy" });
    expect(entry({ action: "borrow" })).toMatchObject({ accountId: "amy", toAccountId: "bank" });
    expect(entry({ action: "collect", note: " 午餐 ", time: "12:30" })).toMatchObject({
      accountId: "amy",
      toAccountId: "bank",
      note: "收款・午餐",
      time: "12:30",
    });
  });

  it("沒有時間就不存 time；支援算式", () => {
    const t = entry({ amountInput: "100+50" });
    expect(t.amount).toBe(150);
    expect(t).not.toHaveProperty("time");
    expect(t).not.toHaveProperty("toAmount");
  });

  it("檢查帳戶、幣別、金額、日期", () => {
    const errors = (o: Partial<DebtEntryDraft>) =>
      debtEntryFromDraft(draft(o), { accounts, id: "x" }).errors;
    expect(errors({ accountId: "" })?.account).toBe("請選擇帳戶");
    expect(errors({ accountId: "bob" })?.account).toBe("請選擇帳戶");
    expect(errors({ accountId: "usd-bank" })?.account).toContain("幣別");
    expect(errors({ counterpartyId: "bank" })?.counterparty).toBeDefined();
    expect(errors({ amountInput: "" })?.amount).toBe("請輸入金額");
    expect(errors({ amountInput: "1.5" })?.amount).toBeDefined();
    expect(errors({ date: "2026-02-30" })?.date).toBeDefined();
    expect(errors({ note: "字".repeat(100) })?.note).toBeDefined();
  });
});

describe("T16 外幣消費改成借還款", () => {
  it("清掉原始幣別、原始金額與海外手續費", () => {
    const expense: Transaction = {
      id: "jp",
      type: "expense",
      amount: 2639,
      accountId: "bank",
      categoryId: "food",
      date: "2026-12-20",
      createdAt: 1,
      updatedAt: 1,
      originalCurrency: "JPY",
      originalAmount: 12000,
      foreignFee: 39,
      originalFee: 180,
    };
    const tx = debtEntryFromDraft(draft({}), {
      accounts,
      id: "ignored",
      base: expense,
    }).transaction!;
    expect(tx).toMatchObject({ id: "jp", type: "transfer" });
    for (const key of ["originalCurrency", "originalAmount", "foreignFee", "originalFee"]) {
      expect(tx).not.toHaveProperty(key);
    }
  });
});

describe("未結金額（完成條件：部分還款後未結金額正確）", () => {
  const txs = [
    entry({ action: "lend", amountInput: "1000", date: "2026-11-01" }),
    entry({ action: "collect", amountInput: "300", date: "2026-11-15" }),
    entry({ action: "lend", amountInput: "200", date: "2026-11-20" }),
    entry({ action: "collect", amountInput: "150", date: "2026-12-01" }),
    entry({ counterpartyId: "bob", action: "borrow", amountInput: "5000", date: "2026-10-01" }),
    entry({ counterpartyId: "bob", action: "repay", amountInput: "1200", date: "2026-10-10" }),
  ];

  it("對方欠我：代墊 1000、收 300、再借 200、收 150 → 750", () => {
    const summary = summarizeDebts(accounts, txs).find((s) => s.account.id === "amy")!;
    expect(summary.outstanding).toBe(750);
    expect(summary.count).toBe(4);
    expect(summary.lastDate).toBe("2026-12-01");
    expect(debtStatus(summary.outstanding)).toBe("receivable");
  });

  it("我欠對方：借入 5000、還 1200 → −3800", () => {
    const summary = summarizeDebts(accounts, txs).find((s) => s.account.id === "bob")!;
    expect(summary.outstanding).toBe(-3800);
    expect(debtStatus(summary.outstanding)).toBe("payable");
  });

  it("一般帳戶餘額同步正確；借還款不計入收支", () => {
    const balances = accountBalances(accounts, txs);
    // 10000 − 1000 + 300 − 200 + 150 + 5000 − 1200
    expect(balances.get("bank")).toBe(13050);
    expect(sumIncomeExpense(txs)).toEqual({ income: 0, expense: 0, net: 0 });
  });

  it("還清後變已結清，排到最後", () => {
    const settled = [...txs, entry({ action: "collect", amountInput: "750", date: "2026-12-05" })];
    const summaries = summarizeDebts(accounts, settled);
    expect(summaries.map((s) => [s.account.id, s.outstanding])).toEqual([
      ["bob", -3800],
      ["amy", 0],
    ]);
    expect(debtStatus(0)).toBe("settled");
  });

  it("debtTotals 依幣別分開加總應收與應付", () => {
    expect(debtTotals(summarizeDebts(accounts, txs), "TWD")).toEqual([
      { currency: "TWD", receivable: 750, payable: 3800 },
    ]);
  });

  it("counterpartyTransactions 只列這個對象、新的在前", () => {
    expect(counterpartyTransactions("amy", txs).map((t) => t.date)).toEqual([
      "2026-12-01",
      "2026-11-20",
      "2026-11-15",
      "2026-11-01",
    ]);
  });
});

describe("提示與顯示", () => {
  it("超額收款／還款回傳超過的金額", () => {
    expect(debtOverpayment("collect", 750, 1000)).toBe(250);
    expect(debtOverpayment("collect", 750, 700)).toBe(0);
    expect(debtOverpayment("repay", -300, 500)).toBe(200);
    expect(debtOverpayment("collect", -300, 100)).toBe(100);
    expect(debtOverpayment("lend", 0, 100)).toBe(0);
  });

  it("建議動作依未結金額", () => {
    expect(suggestedDebtActions(100)).toEqual(["collect", "lend"]);
    expect(suggestedDebtActions(-100)).toEqual(["lend", "collect"]);
    expect(suggestedDebtActions(0)).toEqual(["lend", "collect"]);
  });

  it("列表標題：跟對象之間的轉帳顯示「應收應付」", () => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const display = describeTransaction(entry({ action: "lend" }), byId, new Map(), new Map());
    expect(display.title).toBe("應收應付");
    expect(display.accountLabel).toBe("bank → 小美");
  });
});

describe("X07 銷帳差額", () => {
  const categories: Category[] = [
    { id: "overtime", name: "加班費", kind: "income", archived: false, sortOrder: 0 },
    { id: "fee", name: "手續費", kind: "expense", archived: false, sortOrder: 1 },
    { id: "old", name: "舊分類", kind: "expense", archived: true, sortOrder: 2 },
  ];
  const settle = (o: Partial<DebtEntryDraft>, outstanding: number, extra = {}) =>
    debtEntryFromDraft(draft({ settle: true, ...o }), {
      accounts,
      categories,
      id: "s1",
      now: 5,
      outstanding,
      ...extra,
    });

  it("收款多收：轉帳＝欠款、差額記收入，一般帳戶合計等於實收", () => {
    const r = settle(
      { action: "collect", amountInput: "1200", settlementCategoryId: "overtime", time: "09:00" },
      1000,
    );
    expect(r.transaction).toMatchObject({ amount: 1000, accountId: "amy", toAccountId: "bank" });
    expect(r.settlement).toMatchObject({
      id: "s1-settle",
      type: "income",
      amount: 200,
      accountId: "bank",
      categoryId: "overtime",
      settlementForTransferId: "s1",
      note: "銷帳差額",
      time: "09:00",
    });
    const balances = accountBalances(accounts, [r.transaction!, r.settlement!]);
    expect(balances.get("amy")).toBe(-1000);
    expect(balances.get("bank")).toBe(10000 + 1200);
  });

  it("收款少收（手續費自付）記支出；還款多付記支出、少付記收入", () => {
    expect(
      settle({ action: "collect", amountInput: "985", settlementCategoryId: "fee" }, 1000)
        .settlement,
    ).toMatchObject({ type: "expense", amount: 15 });
    const repay = settle(
      { action: "repay", amountInput: "1015", settlementCategoryId: "fee" },
      -1000,
    );
    expect(repay.transaction).toMatchObject({
      amount: 1000,
      accountId: "bank",
      toAccountId: "amy",
    });
    expect(repay.settlement).toMatchObject({ type: "expense", amount: 15 });
    expect(
      settle({ action: "repay", amountInput: "900", settlementCategoryId: "overtime" }, -1000)
        .settlement,
    ).toMatchObject({ type: "income", amount: 100 });
  });

  it("差額 0 不記差額；修改時舊差額放進 deleteIds", () => {
    const existing = settle(
      { action: "collect", amountInput: "1200", settlementCategoryId: "overtime" },
      1000,
    ).settlement!;
    const r = settle({ action: "collect", amountInput: "1000" }, 1000, {
      existingSettlement: existing,
    });
    expect(r.settlement).toBeUndefined();
    expect(r.deleteIds).toEqual(["s1-settle"]);
  });

  it("沒有可銷的欠款、差額沒選分類、分類種類不符或已封存都是錯誤", () => {
    expect(settle({ action: "collect" }, 0).errors?.settle).toBeDefined();
    expect(settle({ action: "repay" }, 500).errors?.settle).toBeDefined();
    expect(
      settle({ action: "collect", amountInput: "1200" }, 1000).errors?.settlementCategory,
    ).toContain("收入");
    expect(
      settle({ action: "collect", amountInput: "1200", settlementCategoryId: "fee" }, 1000).errors
        ?.settlementCategory,
    ).toBeDefined();
    expect(
      settle({ action: "collect", amountInput: "900", settlementCategoryId: "old" }, 1000).errors
        ?.settlementCategory,
    ).toContain("封存");
  });

  it("代墊、借入勾了銷帳也照一般記法", () => {
    const r = settle({ action: "lend", amountInput: "300" }, 0);
    expect(r.transaction?.amount).toBe(300);
    expect(r.settlement).toBeUndefined();
  });

  it("修改：保留 id、createdAt、對帳狀態與既有差額的 id", () => {
    const first = settle(
      { action: "collect", amountInput: "1200", settlementCategoryId: "overtime" },
      1000,
    );
    const base = { ...first.transaction!, reconciled: true, createdAt: 1 };
    const again = debtEntryFromDraft(
      draft({
        action: "collect",
        amountInput: "1300",
        settle: true,
        settlementCategoryId: "overtime",
      }),
      {
        accounts,
        categories,
        id: "ignored",
        now: 9,
        base,
        existingSettlement: first.settlement,
        outstanding: 1000,
      },
    );
    expect(again.transaction).toMatchObject({
      id: "s1",
      createdAt: 1,
      updatedAt: 9,
      reconciled: true,
    });
    expect(again.settlement).toMatchObject({ id: "s1-settle", amount: 300, updatedAt: 9 });
  });

  it("debtDraftFromTransaction 還原動作、備註與實收金額", () => {
    const r = settle(
      {
        action: "collect",
        amountInput: "1200",
        note: "11 月加班",
        settlementCategoryId: "overtime",
      },
      1000,
    );
    expect(debtDraftFromTransaction(r.transaction!, accounts, r.settlement)).toMatchObject({
      action: "collect",
      counterpartyId: "amy",
      accountId: "bank",
      amountInput: "1200",
      note: "11 月加班",
      settle: true,
      settlementCategoryId: "overtime",
    });
    const repay = settle(
      { action: "repay", amountInput: "1015", settlementCategoryId: "fee" },
      -1000,
    );
    expect(
      debtDraftFromTransaction(repay.transaction!, accounts, repay.settlement)?.amountInput,
    ).toBe("1015");
    expect(debtDraftFromTransaction(entry({ action: "borrow" }), accounts)?.action).toBe("borrow");
  });

  it("備註沒有動作名稱時依方向判斷；不是借還款回 undefined", () => {
    expect(parseDebtEntryNote("匯入的備註", "out")).toEqual({ action: "lend", note: "匯入的備註" });
    expect(parseDebtEntryNote(undefined, "in")).toEqual({ action: "collect", note: "" });
    // 方向不符的動作名稱不採用
    expect(parseDebtEntryNote("收款・x", "out").action).toBe("lend");
    const plain: Transaction = { ...entry({}), toAccountId: "usd-bank" };
    expect(debtDraftFromTransaction(plain, accounts)).toBeUndefined();
  });

  it("改名前的備註「借出」當作代墊，不會重複加動作名稱", () => {
    expect(parseDebtEntryNote("借出・午餐", "out")).toEqual({ action: "lend", note: "午餐" });
  });

  it("debtTransferDelta、debtCounterpartyOptions", () => {
    const lend = entry({ action: "lend", amountInput: "500" });
    expect(debtTransferDelta(lend, "amy")).toBe(500);
    expect(debtTransferDelta(entry({ action: "collect", amountInput: "200" }), "amy")).toBe(-200);
    const archived = { ...bob, archived: true };
    expect(debtCounterpartyOptions([bank, amy, archived]).map((a) => a.id)).toEqual(["amy"]);
    expect(debtCounterpartyOptions([bank, amy, archived], "bob").map((a) => a.id)).toEqual([
      "amy",
      "bob",
    ]);
  });
});

describe("counterpartyHistory", () => {
  it("銷帳差額緊接在它的轉帳後面；別的對象的差額不列", () => {
    const lend = entry({ action: "lend", date: "2026-11-01" });
    const collect = entry({ action: "collect", date: "2026-12-01" });
    const diff: Transaction = {
      ...collect,
      id: "diff",
      type: "income",
      accountId: "bank",
      toAccountId: undefined,
      settlementForTransferId: collect.id,
    };
    const other: Transaction = { ...diff, id: "other", settlementForTransferId: "nope" };
    expect(counterpartyHistory("amy", [other, diff, lend, collect]).map((x) => x.id)).toEqual([
      collect.id,
      "diff",
      lend.id,
    ]);
  });
});

describe("X08 勾選銷帳", () => {
  const categories: Category[] = [
    { id: "other-in", name: "其他收入", kind: "income", archived: false, sortOrder: 0 },
    { id: "bad-debt", name: "呆帳", kind: "expense", archived: false, sortOrder: 1 },
    { id: "old", name: "舊分類", kind: "expense", archived: true, sortOrder: 2 },
  ];
  const lunch = entry({ action: "lend", amountInput: "300", date: "2026-12-01" });
  const taxi = entry({ action: "lend", amountInput: "200", date: "2026-12-02" });
  const paid = entry({ action: "collect", amountInput: "520", date: "2026-12-05" });
  const bobLend = entry({ action: "lend", counterpartyId: "bob", amountInput: "100" });
  const transactions = [lunch, taxi, paid, bobLend];
  const clear = (
    ids: string[],
    o: { categoryId?: string; rateInput?: string } = {},
    txs = transactions,
  ) =>
    clearDebtEntries(
      {
        counterpartyId: "amy",
        transactionIds: ids,
        categoryId: o.categoryId ?? "",
        date: "2026-12-10",
        rateInput: o.rateInput,
      },
      { accounts, categories, transactions: txs, clearingId: "c1", now: 99 },
    );

  it("剛好抵銷：只標記，沒有差額", () => {
    const back = entry({ action: "collect", amountInput: "300" });
    const r = clear([lunch.id, back.id], {}, [...transactions, back]);
    expect(r.errors).toBeUndefined();
    expect(r.difference).toBeUndefined();
    expect(r.updated!.map((t) => t.debtClearingId)).toEqual(["c1", "c1"]);
  });

  it("多收：差額記成對象帳戶上的收入，整組對未結金額影響為 0", () => {
    const r = clear([lunch.id, taxi.id, paid.id], { categoryId: "other-in" });
    expect(r.difference).toMatchObject({
      id: "c1",
      type: "income",
      amount: 20,
      accountId: "amy",
      categoryId: "other-in",
      date: "2026-12-10",
      debtClearingId: "c1",
    });
    const before = accountBalances(accounts, transactions).get("amy")!;
    const after = accountBalances(accounts, [...transactions, r.difference!]).get("amy")!;
    expect(before).toBe(-20);
    expect(after).toBe(0);
    // 一般帳戶不受影響
    expect(accountBalances(accounts, [...transactions, r.difference!]).get("bank")).toBe(
      accountBalances(accounts, transactions).get("bank"),
    );
  });

  it("少收（不收了）：差額記支出；分類種類要對、不能封存", () => {
    expect(clear([lunch.id]).errors?.category).toBe("請選擇差額的支出分類");
    expect(clear([lunch.id], { categoryId: "other-in" }).errors?.category).toBeDefined();
    expect(clear([lunch.id], { categoryId: "old" }).errors?.category).toMatch(/封存/);
    expect(clear([lunch.id], { categoryId: "bad-debt" }).difference).toMatchObject({
      type: "expense",
      amount: 300,
    });
  });

  it("不能勾別人的、已銷帳的、空的", () => {
    expect(clear([]).errors?.selection).toBeDefined();
    expect(clear([bobLend.id]).errors?.selection).toBeDefined();
    const done = { ...lunch, debtClearingId: "old-c" };
    expect(
      clear([lunch.id], { categoryId: "bad-debt" }, [done, taxi]).errors?.selection,
    ).toBeDefined();
    expect(clearableDebtEntries("amy", [done, taxi]).map((t) => t.id)).toEqual([taxi.id]);
  });

  it("外幣對象的差額要匯率並換算", () => {
    const yen = newCounterparty({ id: "yen", name: "日本", currency: "JPY", sortOrder: 5 });
    const jpyBank = account({ id: "jpy-bank", currency: "JPY" });
    const all = [...accounts, yen, jpyBank];
    const lent = debtEntryFromDraft(
      draft({ counterpartyId: "yen", accountId: "jpy-bank", amountInput: "1000" }),
      { accounts: all, id: "y1", now: 1 },
    ).transaction!;
    const run = (rateInput: string) =>
      clearDebtEntries(
        {
          counterpartyId: "yen",
          transactionIds: ["y1"],
          categoryId: "bad-debt",
          date: "2026-12-10",
          rateInput,
        },
        {
          accounts: all,
          categories,
          transactions: [lent],
          clearingId: "c2",
          now: 1,
          primaryCurrency: "TWD",
        },
      );
    expect(run("").errors?.rate).toBeDefined();
    expect(run("0.2").difference).toMatchObject({ rate: "0.2", baseAmount: 200 });
  });

  it("取消銷帳：轉帳拿掉標記、差額刪除", () => {
    const r = clear([lunch.id, taxi.id, paid.id], { categoryId: "other-in" });
    const saved = [...r.updated!, bobLend];
    const released = releaseDebtClearing("c1", saved, { now: 100 });
    expect(released.deleteIds).toEqual(["c1"]);
    expect(released.updated).toHaveLength(3);
    expect(released.updated.every((t) => t.debtClearingId === undefined)).toBe(true);
  });

  it("對象頁分段：未銷帳與已銷帳（依銷帳日）", () => {
    const r = clear([lunch.id, taxi.id, paid.id], { categoryId: "other-in" });
    const history = counterpartyHistory("amy", [...r.updated!, bobLend]);
    expect(unclearedEntries(history)).toEqual([]);
    expect(clearedGroups(history)).toMatchObject([{ id: "c1", date: "2026-12-10", count: 3 }]);
  });

  it("修改已銷帳的紀錄：只改備註保留；改金額整組解除", () => {
    const r = clear([lunch.id, taxi.id, paid.id], { categoryId: "other-in" });
    const saved = r.updated!;
    const cleared = saved.find((t) => t.id === lunch.id)!;
    expect(
      debtClearingAfterEdit(cleared, { ...cleared, note: "代墊・午餐" }, saved, accounts),
    ).toBeUndefined();
    const changed = debtClearingAfterEdit(
      cleared,
      { ...cleared, amount: 350 },
      saved,
      accounts,
      100,
    )!;
    expect(changed.transaction.debtClearingId).toBeUndefined();
    expect(changed.deleteIds).toEqual(["c1"]);
    expect(changed.updated.map((t) => t.id).sort()).toEqual([paid.id, taxi.id].sort());
  });
});

describe("暫不指定對象", () => {
  const unassignedDraft = (o: Partial<DebtEntryDraft> = {}) =>
    draft({ counterpartyId: UNASSIGNED_COUNTERPARTY, ...o });

  it("沒有「未指定」對象時依帳戶幣別新建，交易記到它", () => {
    const result = debtEntryFromDraft(
      unassignedDraft({ accountId: "usd-bank", amountInput: "12.5" }),
      {
        accounts,
        id: "t-new",
        now: 1,
      },
    );
    expect(result.errors).toBeUndefined();
    expect(result.counterparty).toMatchObject({
      id: "t-new-counterparty",
      name: "未指定",
      type: "debt",
      currency: "USD",
      initialBalance: 0,
      archived: false,
      sortOrder: 4,
    });
    expect(result.transaction).toMatchObject({
      type: "transfer",
      accountId: "usd-bank",
      toAccountId: "t-new-counterparty",
      amount: 1250,
    });
  });

  it("已有同幣別的「未指定」對象就沿用，不再新建；封存的會解除封存", () => {
    const twd = newCounterparty({ id: "u-twd", name: "未指定", currency: "TWD", sortOrder: 9 });
    const reused = debtEntryFromDraft(unassignedDraft({ action: "collect" }), {
      accounts: [...accounts, twd],
      id: "t1",
    });
    expect(reused.counterparty).toBeUndefined();
    expect(reused.transaction).toMatchObject({ accountId: "u-twd", toAccountId: "bank" });

    const archived = { ...twd, archived: true };
    const revived = debtEntryFromDraft(unassignedDraft(), {
      accounts: [...accounts, archived],
      id: "t2",
    });
    expect(revived.counterparty).toEqual({ ...twd, archived: false });
    expect(revived.transaction?.toAccountId).toBe("u-twd");
  });

  it("沒選帳戶時只報帳戶錯誤，不報對象錯誤", () => {
    const result = debtEntryFromDraft(unassignedDraft({ accountId: "" }), { accounts, id: "t3" });
    expect(result.errors).toEqual({ account: "請選擇帳戶" });
  });

  it("付款帳戶不限幣別；「未指定」對象不列在對象選單，依幣別找得到", () => {
    const twd = newCounterparty({ id: "u-twd", name: " 未指定 ", currency: "TWD", sortOrder: 9 });
    const all = [...accounts, twd];
    expect(debtPaymentAccounts(all).map((a) => a.id)).toEqual(["bank", "usd-bank"]);
    expect(debtCounterpartyOptions(all).map((a) => a.id)).toEqual(["amy", "bob"]);
    expect(findUnassignedCounterparty(all, "TWD")?.id).toBe("u-twd");
    expect(findUnassignedCounterparty(all, "USD")).toBeUndefined();
  });

  it("修改時可以從「未指定」改成真正的對象", () => {
    const twd = newCounterparty({ id: "u-twd", name: "未指定", currency: "TWD", sortOrder: 9 });
    const all = [...accounts, twd];
    const original = debtEntryFromDraft(unassignedDraft(), {
      accounts: all,
      id: "t4",
    }).transaction!;
    const moved = debtEntryFromDraft(draft({ counterpartyId: "amy" }), {
      accounts: all,
      id: "ignored",
      base: original,
    });
    expect(moved.transaction).toMatchObject({ id: "t4", accountId: "bank", toAccountId: "amy" });
  });
});
