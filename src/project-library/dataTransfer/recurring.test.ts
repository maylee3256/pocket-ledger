import { describe, expect, it } from "vitest";
import type { Account, RecurringRule } from "../interface/ledger";
import {
  compareRecurringRules,
  describeRecurrence,
  isRecurringRuleEnded,
  occurrenceDate,
  planRecurringRule,
  planRecurringRun,
  recurringTransactionId,
  ruleFromSubmission,
  transactionFromRule,
  transactionFromTemplate,
  validateRecurringRule,
  type RecurringRunContext,
} from "./recurring";
import { LedgerIntegrityError } from "./ledgerIntegrity";

const rule = (o: Partial<RecurringRule> = {}): RecurringRule => ({
  id: "rent",
  frequency: "monthly",
  interval: 1,
  nextDate: "2026-01-31",
  template: { type: "expense", amount: 20000, accountId: "cash", categoryId: "rent" },
  ...o,
});

const accounts = new Map<string, Pick<Account, "currency">>([
  ["cash", { currency: "TWD" }],
  ["usd", { currency: "USD" }],
  ["bank", { currency: "TWD" }],
]);

const ctx = (today: string): RecurringRunContext => ({
  today,
  now: 1000,
  accountsById: accounts,
  primaryCurrency: "TWD",
});

const datesOf = (plan: ReturnType<typeof planRecurringRule>) =>
  plan?.transactions.map((t) => t.date) ?? [];

describe("occurrenceDate：月底日期", () => {
  it("31 日的月規則：小月記在月底，之後的月份回到 31 日（不漂移）", () => {
    const dates = Array.from({ length: 6 }, (_, i) =>
      occurrenceDate("2026-01-31", "monthly", 1, i),
    );
    expect(dates).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
  });

  it("閏年 2 月是 29 日", () => {
    expect(occurrenceDate("2028-01-31", "monthly", 1, 1)).toBe("2028-02-29");
    expect(occurrenceDate("2027-12-30", "monthly", 1, 2)).toBe("2028-02-29");
  });

  it("每 2 個月、跨年", () => {
    expect(occurrenceDate("2026-10-31", "monthly", 2, 1)).toBe("2026-12-31");
    expect(occurrenceDate("2026-10-31", "monthly", 2, 2)).toBe("2027-02-28");
    expect(occurrenceDate("2026-12-31", "monthly", 1, 2)).toBe("2027-02-28");
  });

  it("2/29 的年規則：平年 2/28，閏年回到 2/29", () => {
    expect(
      Array.from({ length: 5 }, (_, i) => occurrenceDate("2028-02-29", "yearly", 1, i)),
    ).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  it("每天、每 2 週跨月與跨年", () => {
    expect(occurrenceDate("2026-12-30", "daily", 1, 3)).toBe("2027-01-02");
    expect(occurrenceDate("2026-12-23", "weekly", 2, 1)).toBe("2027-01-06");
    expect(occurrenceDate("2028-02-27", "daily", 2, 1)).toBe("2028-02-29");
  });
});

describe("planRecurringRule：補產生", () => {
  it("補產生到今天（含今天），nextDate 推到下一期，月底日期正確", () => {
    const plan = planRecurringRule(rule(), ctx("2026-04-30"));
    expect(datesOf(plan)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(plan?.rule).toMatchObject({ anchorDate: "2026-01-31", nextDate: "2026-05-31" });
  });

  it("沒到期回傳 null", () => {
    expect(planRecurringRule(rule({ nextDate: "2026-02-01" }), ctx("2026-01-31"))).toBeNull();
  });

  it("用推進後的規則再跑一次（同一天）不會再產生", () => {
    const first = planRecurringRule(rule(), ctx("2026-03-31"))!;
    expect(planRecurringRule(first.rule, ctx("2026-03-31"))).toBeNull();
  });

  it("分兩次補（2/28 先補一次、4/30 再補）跟一次補完的結果一樣，31 日不會漂成 28 日", () => {
    const once = planRecurringRule(rule(), ctx("2026-04-30"))!;
    const first = planRecurringRule(rule(), ctx("2026-02-28"))!;
    expect(first.rule.nextDate).toBe("2026-03-31");
    const second = planRecurringRule(first.rule, ctx("2026-04-30"))!;
    expect([...datesOf(first), ...datesOf(second)]).toEqual(datesOf(once));
    expect(second.rule.nextDate).toBe(once.rule.nextDate);
  });

  it("同一期的交易 id 固定：重跑（例如 nextDate 沒寫成功）產生的 id 一樣", () => {
    const a = planRecurringRule(rule(), ctx("2026-02-28"))!;
    const b = planRecurringRule(rule(), { ...ctx("2026-02-28"), now: 9999 })!;
    expect(a.transactions.map((t) => t.id)).toEqual(b.transactions.map((t) => t.id));
    expect(a.transactions[0].id).toBe(recurringTransactionId("rent", "2026-01-31"));
  });

  it("舊規則沒有 anchorDate：以 nextDate 起算並補上 anchorDate", () => {
    const plan = planRecurringRule(rule({ nextDate: "2026-03-31" }), ctx("2026-03-31"));
    expect(plan?.rule.anchorDate).toBe("2026-03-31");
  });

  it("有 anchorDate 時，nextDate 之前的期數不補（已產生過）", () => {
    const plan = planRecurringRule(
      rule({ anchorDate: "2026-01-31", nextDate: "2026-02-28" }),
      ctx("2026-03-31"),
    );
    expect(datesOf(plan)).toEqual(["2026-02-28", "2026-03-31"]);
    expect(plan?.rule.nextDate).toBe("2026-04-30");
  });

  it("每天的規則跨閏日；起算日很久以前也只從 nextDate 開始", () => {
    const plan = planRecurringRule(
      rule({ frequency: "daily", anchorDate: "2020-01-01", nextDate: "2028-02-28" }),
      ctx("2028-03-01"),
    );
    expect(datesOf(plan)).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  });

  it("結束日之後不再產生；已結束的規則再跑不必更新", () => {
    const plan = planRecurringRule(rule({ endDate: "2026-03-31" }), ctx("2026-06-30"))!;
    expect(datesOf(plan)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(isRecurringRuleEnded(plan.rule)).toBe(true);
    expect(planRecurringRule(plan.rule, ctx("2026-12-31"))).toBeNull();
  });

  it("一次最多補的期數有上限，nextDate 停在下一個沒產生的期數", () => {
    const plan = planRecurringRule(
      rule({ frequency: "daily", nextDate: "2000-01-01" }),
      ctx("2026-12-12"),
    )!;
    expect(plan.transactions).toHaveLength(3700);
    const last = plan.transactions.at(-1)!.date;
    expect(plan.rule.nextDate).toBe(occurrenceDate(last, "daily", 1, 1));
  });

  it("planRecurringRun 只回傳到期的規則", () => {
    const plans = planRecurringRun(
      [rule({ id: "a" }), rule({ id: "b", nextDate: "2027-01-01" })],
      ctx("2026-01-31"),
    );
    expect(plans.map((p) => p.rule.id)).toEqual(["a"]);
  });
});

describe("transactionFromTemplate", () => {
  it("帶入範本欄位；不帶 time 與手續費關聯", () => {
    const tx = transactionFromTemplate(
      rule({
        template: {
          type: "expense",
          amount: 390,
          accountId: "cash",
          categoryId: "sub",
          projectId: "p1",
          note: "影音訂閱",
          time: "09:00",
        },
      }),
      "2026-12-05",
      ctx("2026-12-05"),
    );
    expect(tx).toEqual({
      id: "recurring-rent-2026-12-05",
      type: "expense",
      amount: 390,
      accountId: "cash",
      categoryId: "sub",
      projectId: "p1",
      note: "影音訂閱",
      date: "2026-12-05",
      createdAt: 1000,
      updatedAt: 1000,
    });
  });

  it("外幣帳戶：用範本匯率重算 baseAmount 並存在交易上", () => {
    const tx = transactionFromTemplate(
      rule({
        template: {
          type: "expense",
          amount: 1099,
          accountId: "usd",
          rate: "31.5",
          baseAmount: 1,
        },
      }),
      "2026-12-05",
      ctx("2026-12-05"),
    );
    // $10.99 × 31.5 = 346.185 → 346
    expect(tx).toMatchObject({ rate: "31.5", baseAmount: 346 });
  });

  it("外幣範本沒有匯率：不猜匯率（報表標示缺匯率）", () => {
    const tx = transactionFromTemplate(
      rule({ template: { type: "expense", amount: 1099, accountId: "usd" } }),
      "2026-12-05",
      ctx("2026-12-05"),
    );
    expect(tx.rate).toBeUndefined();
    expect(tx.baseAmount).toBeUndefined();
  });

  it("主幣別帳戶不存匯率；轉帳保留轉入帳戶與 toAmount", () => {
    const tx = transactionFromTemplate(
      rule({
        template: {
          type: "transfer",
          amount: 5000,
          accountId: "cash",
          toAccountId: "usd",
          toAmount: 15873,
          rate: "31.5",
        },
      }),
      "2026-12-05",
      ctx("2026-12-05"),
    );
    expect(tx).toMatchObject({ type: "transfer", toAccountId: "usd", toAmount: 15873 });
    expect(tx.rate).toBeUndefined();
  });
});

describe("validateRecurringRule", () => {
  it("合法規則通過", () => {
    expect(() => validateRecurringRule(rule({ anchorDate: "2026-01-31" }))).not.toThrow();
  });

  it.each([
    ["間隔 0", rule({ interval: 0 })],
    ["間隔小數", rule({ interval: 1.5 })],
    ["間隔太大", rule({ interval: 100 })],
    ["日期不存在", rule({ nextDate: "2026-02-30" })],
    ["起算日晚於下一次", rule({ anchorDate: "2026-03-01", nextDate: "2026-02-01" })],
    ["結束早於第一次", rule({ endDate: "2026-01-01" })],
    ["金額小數", rule({ template: { type: "expense", amount: 1.5, accountId: "cash" } })],
    ["沒有帳戶", rule({ template: { type: "expense", amount: 1, accountId: "" } })],
    [
      "轉帳同帳戶",
      rule({ template: { type: "transfer", amount: 1, accountId: "cash", toAccountId: "cash" } }),
    ],
    ["頻率不正確", rule({ frequency: "hourly" as RecurringRule["frequency"] })],
  ])("%s 被拒絕", (_, r) => {
    expect(() => validateRecurringRule(r)).toThrow(LedgerIntegrityError);
  });

  it("已結束的規則仍可存回", () => {
    expect(() =>
      validateRecurringRule(
        rule({ anchorDate: "2026-01-31", nextDate: "2026-05-31", endDate: "2026-03-31" }),
      ),
    ).not.toThrow();
  });
});

describe("describeRecurrence", () => {
  it.each([
    [rule({ frequency: "daily" }), "每天"],
    [rule({ frequency: "daily", interval: 3 }), "每 3 天"],
    [rule({ frequency: "weekly", nextDate: "2026-12-09" }), "每週三"],
    [rule({ frequency: "weekly", interval: 2, nextDate: "2026-12-09" }), "每 2 週（週三）"],
    [rule({ nextDate: "2026-12-05" }), "每月 5 日"],
    [rule(), "每月 31 日（小月記在月底）"],
    [rule({ interval: 3, nextDate: "2026-12-05" }), "每 3 個月的 5 日"],
    [
      rule({ frequency: "yearly", nextDate: "2028-02-29" }),
      "每年 2 月 29 日（平年記在 2 月 28 日）",
    ],
    [
      rule({ frequency: "yearly", anchorDate: "2026-07-01", nextDate: "2027-07-01" }),
      "每年 7 月 1 日",
    ],
  ])("%#", (r, text) => {
    expect(describeRecurrence(r)).toBe(text);
  });
});

it("compareRecurringRules：進行中依下一次日期，已結束排最後", () => {
  const rules = [
    rule({ id: "ended", nextDate: "2026-01-01", endDate: "2025-12-31" }),
    rule({ id: "late", nextDate: "2027-03-01" }),
    rule({ id: "soon", nextDate: "2027-01-01" }),
  ];
  expect(rules.sort(compareRecurringRules).map((r) => r.id)).toEqual(["soon", "late", "ended"]);
});

describe("ruleFromSubmission / transactionFromRule", () => {
  const fields = { frequency: "monthly" as const, interval: 1 };

  it("表單的交易 → 規則：日期是下一次與起算日，範本不含 id、日期、時間", () => {
    const tx = transactionFromRule(rule({ nextDate: "2026-12-31" }));
    const r = ruleFromSubmission(
      { ...tx, time: "10:00", updatedAt: 9 },
      { ...fields, endDate: "2027-12-31" },
    );
    expect(r).toEqual({
      id: "rent",
      frequency: "monthly",
      interval: 1,
      nextDate: "2026-12-31",
      anchorDate: "2026-12-31",
      endDate: "2027-12-31",
      template: { type: "expense", amount: 20000, accountId: "cash", categoryId: "rent" },
    });
  });

  it("只改金額時沿用原本的起算日（31 日規則在 2 月改，3 月仍是 31 日）", () => {
    const existing = rule({ anchorDate: "2026-01-31", nextDate: "2026-02-28" });
    const r = ruleFromSubmission(
      { ...transactionFromRule(existing), amount: 21000 },
      fields,
      existing,
    );
    expect(r.anchorDate).toBe("2026-01-31");
    expect(planRecurringRule(r, ctx("2026-03-31"))?.transactions.map((t) => t.date)).toEqual([
      "2026-02-28",
      "2026-03-31",
    ]);
  });

  it("改了日期或頻率就重新起算", () => {
    const existing = rule({ anchorDate: "2026-01-31", nextDate: "2026-02-28" });
    const tx = transactionFromRule(existing);
    expect(ruleFromSubmission({ ...tx, date: "2026-03-05" }, fields, existing).anchorDate).toBe(
      "2026-03-05",
    );
    expect(ruleFromSubmission(tx, { ...fields, interval: 2 }, existing).anchorDate).toBe(
      "2026-02-28",
    );
  });
});
