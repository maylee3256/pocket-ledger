import { describe, expect, it } from "vitest";
import type { Account, Category, Transaction } from "../interface/ledger";
import { evaluateBudget } from "./budgets";
import { buildCategoryBreakdown } from "./categoryReport";
import { sumIncomeExpenseInBase } from "./currency";
import { buildMonthlyOverview } from "./monthlyReport";
import { buildPeriodComparison } from "./periodCompare";
import { projectCategoryBreakdown, projectTimeline } from "./projectReport";
import { summarizeProject } from "./projects";
import {
  canRecordRefund,
  draftFromRefund,
  newRefundDraft,
  refundableAmount,
  refundAccountOptions,
  refundFromDraft,
  refundSourcesToSync,
  syncRefunds,
  type RefundDraft,
} from "./refunds";
import { buildMonthlyTrend } from "./trendReport";
import { sumIncomeExpense } from "./transactions";

function account(id: string, currency = "TWD", o: Partial<Account> = {}): Account {
  return {
    id,
    name: id,
    type: "bank",
    currency,
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
    ...o,
  };
}

const accounts = [
  account("cash"),
  account("bank", "TWD", { sortOrder: 1 }),
  account("usd", "USD", { sortOrder: 2 }),
  account("usd2", "USD", { sortOrder: 3 }),
  account("old", "TWD", { archived: true }),
];
const accountsById = new Map(accounts.map((a) => [a.id, a]));

const categories: Category[] = [
  { id: "food", name: "餐飲", kind: "expense", sortOrder: 0, archived: false },
  { id: "lunch", name: "午餐", kind: "expense", parentId: "food", sortOrder: 0, archived: false },
  { id: "shop", name: "購物", kind: "expense", sortOrder: 1, archived: false },
  { id: "salary", name: "薪水", kind: "income", sortOrder: 0, archived: false },
];

const tx = (o: Partial<Transaction> & Pick<Transaction, "id">): Transaction => ({
  type: "expense",
  amount: 1000,
  accountId: "cash",
  categoryId: "shop",
  date: "2026-11-20",
  createdAt: 1,
  updatedAt: 1,
  ...o,
});

const shoes = tx({ id: "shoes", amount: 3000, projectId: "trip" });
const refund = (o: Partial<Transaction> & Pick<Transaction, "id">): Transaction =>
  tx({ type: "income", refundOfId: "shoes", amount: 1000, projectId: "trip", ...o });

const draft = (o: Partial<RefundDraft> = {}): RefundDraft => ({
  amountInput: "1000",
  accountId: "cash",
  date: "2026-12-02",
  time: "",
  note: "",
  ...o,
});

const make = (d: RefundDraft, existing: Transaction[] = [shoes], original = shoes) =>
  refundFromDraft(d, {
    original,
    accounts,
    transactions: existing,
    base: { id: "new", createdAt: 5 },
    now: 9,
    primaryCurrency: "TWD",
  });

describe("記退款的規則", () => {
  it("只有支出可以記退款", () => {
    expect(canRecordRefund(shoes)).toBe(true);
    expect(canRecordRefund(tx({ id: "i", type: "income" }))).toBe(false);
    expect(canRecordRefund(tx({ id: "x", type: "transfer" }))).toBe(false);
    expect(
      make(draft(), [], tx({ id: "pay", type: "income", categoryId: "salary" })).errors?.original,
    ).toBe("只能對支出記退款");
  });

  it("退款存成收入、指向原支出，帶原支出的分類與專案", () => {
    const { transaction } = make(draft({ note: " 退貨 ", time: "09:30" }));
    expect(transaction).toEqual({
      id: "new",
      type: "income",
      amount: 1000,
      accountId: "cash",
      categoryId: "shop",
      projectId: "trip",
      date: "2026-12-02",
      time: "09:30",
      note: "退貨",
      refundOfId: "shoes",
      createdAt: 5,
      updatedAt: 9,
    });
  });

  it("退款累計不能超過原金額；修改既有退款時不算它自己", () => {
    const r1 = refund({ id: "r1", amount: 2000 });
    expect(refundableAmount(shoes, [shoes, r1])).toBe(1000);
    expect(make(draft({ amountInput: "1001" }), [shoes, r1]).errors?.amount).toBe(
      "退款累計不能超過原支出金額",
    );
    expect(make(draft({ amountInput: "1000" }), [shoes, r1]).transaction?.amount).toBe(1000);
    const full = refund({ id: "r2", amount: 1000 });
    expect(make(draft({ amountInput: "1" }), [shoes, r1, full]).errors?.amount).toBe(
      "這筆支出已全額退款",
    );
    // 修改 r1：可以改到 3000 − 1000（r2）
    const edit = refundFromDraft(draft({ amountInput: "2000" }), {
      original: shoes,
      accounts,
      transactions: [shoes, r1, full],
      base: r1,
      now: 9,
    });
    expect(edit.transaction?.amount).toBe(2000);
    expect(edit.transaction?.createdAt).toBe(r1.createdAt);
  });

  it("幣別必須跟原支出相同；封存帳戶不能選（修改時原本的除外）", () => {
    expect(refundAccountOptions(accounts, "TWD").map((a) => a.id)).toEqual(["cash", "bank"]);
    expect(make(draft({ accountId: "bank" })).transaction?.accountId).toBe("bank");
    expect(make(draft({ accountId: "usd" })).errors?.accountId).toBe("請選擇 TWD 帳戶");
    expect(make(draft({ accountId: "old" })).errors?.accountId).toBe("請選擇 TWD 帳戶");
  });

  it("日期不能早於原支出；金額與備註照記帳表單的規則", () => {
    expect(make(draft({ date: "2026-11-19" })).errors?.date).toBe("退款日期不能早於原支出");
    expect(make(draft({ date: "2026-11-20" })).transaction?.date).toBe("2026-11-20");
    expect(make(draft({ amountInput: "" })).errors?.amount).toBe("請輸入金額");
    expect(make(draft({ amountInput: "1.5" })).errors?.amount).toBe("TWD 只能輸入整數");
    expect(make(draft({ amountInput: "500+500" })).transaction?.amount).toBe(1000);
    expect(make(draft({ note: "x".repeat(101) })).errors?.note).toBeDefined();
  });

  it("新草稿預設退回剩下的全額、原帳戶、今天", () => {
    const r1 = refund({ id: "r1", amount: 1200 });
    expect(newRefundDraft(shoes, [shoes, r1], accounts, { today: "2026-12-13" })).toEqual({
      amountInput: "1800",
      accountId: "cash",
      date: "2026-12-13",
      time: "",
      note: "",
    });
    expect(draftFromRefund(r1, accounts).amountInput).toBe("1200");
  });

  it("外幣：沿用原支出匯率；分次退滿時尾差補齊，淨額剛好是 0", () => {
    // USD 10.01 × 31.5 = 315.315 → 315
    const usd = tx({
      id: "usd-buy",
      accountId: "usd",
      amount: 1001,
      rate: "31.5",
      baseAmount: 315,
    });
    const a = refundFromDraft(draft({ accountId: "usd2", amountInput: "5.01" }), {
      original: usd,
      accounts,
      transactions: [usd],
      base: { id: "a", createdAt: 1 },
      primaryCurrency: "TWD",
    }).transaction!;
    // 501 × 31.5 = 157.815 → 158
    expect(a).toMatchObject({ accountId: "usd2", amount: 501, rate: "31.5", baseAmount: 158 });
    const b = refundFromDraft(draft({ accountId: "usd", amountInput: "5" }), {
      original: usd,
      accounts,
      transactions: [usd, a],
      base: { id: "b", createdAt: 2 },
      primaryCurrency: "TWD",
    }).transaction!;
    // 500 × 31.5 = 157.5 → 158，但退滿了：315 − 158 = 157
    expect(b.baseAmount).toBe(157);
    const sum = sumIncomeExpenseInBase([usd, a, b], accountsById, "TWD");
    expect(sum.summary).toEqual({ income: 0, expense: 0, net: 0 });
  });
});

describe("報表以扣除退款後的淨額計算", () => {
  const lunch = tx({ id: "lunch", amount: 200, categoryId: "lunch", date: "2026-12-01" });
  const salary = tx({
    id: "pay",
    type: "income",
    amount: 50000,
    categoryId: "salary",
    date: "2026-12-05",
  });
  const transfer = tx({
    id: "move",
    type: "transfer",
    amount: 700,
    toAccountId: "bank",
    categoryId: undefined,
    date: "2026-12-06",
  });
  // 11 月買鞋 3000，12 月退 1000；12 月另買 2000 的東西又退 500（同月）
  const bag = tx({ id: "bag", amount: 2000, date: "2026-12-03", projectId: undefined });
  const r1 = refund({ id: "r1", amount: 1000, date: "2026-12-04" });
  const r2 = tx({
    id: "r2",
    type: "income",
    refundOfId: "bag",
    amount: 500,
    categoryId: "shop",
    date: "2026-12-08",
  });
  const nov = [shoes];
  const dec = [lunch, salary, transfer, bag, r1, r2];

  it("分類報表：退款從原分類扣掉（完成條件），合計等於月收支的支出", () => {
    const b = buildCategoryBreakdown(dec, categories, accounts, "expense", "TWD");
    // 購物 = 2000 − 500 − 1000（11 月那筆的退款記在退款當天）
    expect(b.slices.find((s) => s.key === "shop")?.amount).toBe(500);
    expect(b.slices.find((s) => s.key === "food")?.amount).toBe(200);
    expect(b.total).toBe(700);
    expect(buildMonthlyOverview("2026-12", dec, accounts, "TWD", "2026-12-31").summary).toEqual({
      income: 50000,
      expense: 700,
      net: 49300,
    });
    // 收入那一邊不含退款
    const income = buildCategoryBreakdown(dec, categories, accounts, "income", "TWD");
    expect(income.total).toBe(50000);
    expect(income.slices.map((s) => s.key)).toEqual(["salary"]);
  });

  it("原支出的月份不受之後的退款影響；退款月份可能是負的淨支出", () => {
    expect(sumIncomeExpense(nov).expense).toBe(3000);
    const onlyRefund = buildCategoryBreakdown([r1], categories, accounts, "expense", "TWD");
    expect(onlyRefund.total).toBe(-1000);
    expect(sumIncomeExpense([r1])).toEqual({ income: 0, expense: -1000, net: 1000 });
  });

  it("趨勢與期間比較用同一套淨額", () => {
    const trend = buildMonthlyTrend("2026-12", 6, [...nov, ...dec], accounts, "TWD");
    expect(trend.points.slice(-2).map((p) => p.expense)).toEqual([3000, 700]);
    const cmp = buildPeriodComparison(nov, dec, categories, accounts, "expense", "TWD");
    const shop = cmp.rows.find((r) => r.key === "shop")!;
    expect([shop.a, shop.b, shop.diff]).toEqual([3000, 500, -2500]);
  });

  it("專案總覽、分類、時間分布都扣掉退款", () => {
    const all = [...nov, ...dec];
    const opts = { accountsById, primaryCurrency: "TWD" };
    expect(summarizeProject("trip", all, opts).expense).toBe(2000);
    expect(projectCategoryBreakdown("trip", all, categories, accounts, "TWD").total).toBe(2000);
    const timeline = projectTimeline("trip", all, accountsById, "TWD");
    expect(timeline.expense).toBe(2000);
    expect(timeline.income).toBe(0);
    expect(timeline.buckets.find((b) => b.key === "2026-12-04")?.expense).toBe(-1000);
  });

  it("預算：退款從退款當月、原分類與專案的已用扣掉", () => {
    const ctx = {
      month: "2026-12",
      accountsById,
      categories,
      primaryCurrency: "TWD",
    };
    const total = { id: "b", name: "每月", period: "monthly" as const, limit: 10000 };
    expect(evaluateBudget(total, dec, ctx).spent).toBe(700);
    expect(evaluateBudget({ ...total, categoryIds: ["shop"] }, dec, ctx).spent).toBe(500);
    expect(
      evaluateBudget({ ...total, period: "custom", projectId: "trip" }, [...nov, ...dec], ctx)
        .spent,
    ).toBe(2000);
  });

  it("轉帳不受影響：不計入收支，退款也不會被當成轉帳", () => {
    const sum = sumIncomeExpenseInBase([transfer, r1], accountsById, "TWD");
    expect(sum.summary).toEqual({ income: 0, expense: -1000, net: 1000 });
  });
});

describe("原支出改分類或專案時同步退款", () => {
  const r1 = refund({ id: "r1" });
  const other = tx({ id: "other", type: "income", categoryId: "salary" });

  it("只挑出改了分類或專案的支出；新增的不算", () => {
    const prev = new Map([[shoes.id, shoes]]);
    expect(refundSourcesToSync([{ ...shoes, amount: 10 }], prev).size).toBe(0);
    expect(refundSourcesToSync([{ ...shoes, categoryId: "food" }], prev).has("shoes")).toBe(true);
    expect(refundSourcesToSync([{ ...shoes, projectId: undefined }], prev).has("shoes")).toBe(true);
    expect(refundSourcesToSync([tx({ id: "new" })], prev).size).toBe(0);
  });

  it("R06：記退款時複製原支出的標籤；原支出改標籤（不計順序）時同步", () => {
    const tagged = { ...shoes, tagIds: ["a", "b"] };
    expect(make(draft(), [tagged], tagged).transaction?.tagIds).toEqual(["a", "b"]);
    const prev = new Map([[shoes.id, tagged]]);
    expect(refundSourcesToSync([{ ...tagged, tagIds: ["b", "a"] }], prev).size).toBe(0);
    const changed = refundSourcesToSync([{ ...tagged, tagIds: ["b"] }], prev);
    expect(syncRefunds(changed, [{ ...r1, tagIds: ["a", "b"] }])[0].tagIds).toEqual(["b"]);
    const cleared = refundSourcesToSync([{ ...tagged, tagIds: undefined }], prev);
    expect(syncRefunds(cleared, [{ ...r1, tagIds: ["a"] }])[0]).not.toHaveProperty("tagIds");
  });

  it("把退款改成原支出的分類與專案；呼叫端同時存的退款不動", () => {
    const changed = new Map([["shoes", { ...shoes, categoryId: "food", projectId: undefined }]]);
    const updated = syncRefunds(changed, [shoes, r1, other], { now: 7 });
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({ id: "r1", categoryId: "food", updatedAt: 7 });
    expect(updated[0]).not.toHaveProperty("projectId");
    expect(syncRefunds(changed, [r1], { skipIds: new Set(["r1"]) })).toEqual([]);
  });
});
