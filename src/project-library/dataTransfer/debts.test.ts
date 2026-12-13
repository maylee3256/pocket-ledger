import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import { selectableAccounts } from "./accounts";
import { accountBalances } from "./balance";
import { describeTransaction } from "./dailyGroups";
import {
  counterpartyTransactions,
  DebtRuleError,
  debtEntryFromDraft,
  debtOverpayment,
  debtPaymentAccounts,
  debtStatus,
  debtTotals,
  newCounterparty,
  suggestedDebtActions,
  summarizeDebts,
  validateCounterparty,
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
  it("借出、還款：一般帳戶 → 對象；借入、收款：對象 → 一般帳戶", () => {
    expect(entry({ action: "lend" })).toMatchObject({
      type: "transfer",
      accountId: "bank",
      toAccountId: "amy",
      amount: 1000,
      note: "借出",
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

describe("未結金額（完成條件：部分還款後未結金額正確）", () => {
  const txs = [
    entry({ action: "lend", amountInput: "1000", date: "2026-11-01" }),
    entry({ action: "collect", amountInput: "300", date: "2026-11-15" }),
    entry({ action: "lend", amountInput: "200", date: "2026-11-20" }),
    entry({ action: "collect", amountInput: "150", date: "2026-12-01" }),
    entry({ counterpartyId: "bob", action: "borrow", amountInput: "5000", date: "2026-10-01" }),
    entry({ counterpartyId: "bob", action: "repay", amountInput: "1200", date: "2026-10-10" }),
  ];

  it("對方欠我：借出 1000、收 300、再借 200、收 150 → 750", () => {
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
    expect(suggestedDebtActions(-100)).toEqual(["repay", "borrow"]);
    expect(suggestedDebtActions(0)).toEqual(["lend", "borrow"]);
  });

  it("列表標題：跟對象之間的轉帳顯示「應收應付」", () => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const display = describeTransaction(entry({ action: "lend" }), byId, new Map(), new Map());
    expect(display.title).toBe("應收應付");
    expect(display.accountLabel).toBe("bank → 小美");
  });
});
