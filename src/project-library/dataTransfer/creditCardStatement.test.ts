import { describe, expect, it } from "vitest";
import type { Account, Transaction } from "../interface/ledger";
import { accountBalance } from "./balance";
import { addMonths } from "./dailyGroups";
import {
  buildCreditCardStatement,
  defaultStatementMonth,
  listStatementMonths,
  statementFlows,
  statementMonthOf,
  statementPeriod,
} from "./creditCardStatement";

function card(fields: Partial<Account> & { statementDay: number }) {
  return {
    id: "card",
    name: "卡",
    type: "credit" as const,
    currency: "TWD",
    initialBalance: 0,
    archived: false,
    sortOrder: 0,
    ...fields,
  };
}

let seq = 0;
function tx(
  fields: Pick<Transaction, "type" | "amount" | "accountId" | "date"> & Partial<Transaction>,
): Transaction {
  seq += 1;
  return { id: `t${String(seq).padStart(3, "0")}`, createdAt: seq, updatedAt: seq, ...fields };
}

const spend = (amount: number, date: string) =>
  tx({ type: "expense", amount, accountId: "card", date });
const refund = (amount: number, date: string) =>
  tx({ type: "income", amount, accountId: "card", date });
const pay = (amount: number, date: string, fields: Partial<Transaction> = {}) =>
  tx({ type: "transfer", amount, accountId: "bank", toAccountId: "card", date, ...fields });

describe("statementPeriod", () => {
  it("5 日結帳、20 日繳款：上月 6 日到本月 5 日，同月 20 日繳", () => {
    expect(statementPeriod({ statementDay: 5, dueDay: 20 }, "2026-03")).toEqual({
      month: "2026-03",
      start: "2026-02-06",
      end: "2026-03-05",
      dueDate: "2026-03-20",
    });
  });

  it("繳款日早於結帳日代表隔月繳；跨年到隔年 1 月", () => {
    expect(statementPeriod({ statementDay: 25, dueDay: 10 }, "2026-12")).toEqual({
      month: "2026-12",
      start: "2026-11-26",
      end: "2026-12-25",
      dueDate: "2027-01-10",
    });
  });

  it("繳款日等於結帳日也是隔月繳", () => {
    expect(statementPeriod({ statementDay: 15, dueDay: 15 }, "2026-04").dueDate).toBe("2026-05-15");
  });

  it("1 月帳單的期間從前一年 12 月開始", () => {
    expect(statementPeriod({ statementDay: 10 }, "2027-01")).toEqual({
      month: "2027-01",
      start: "2026-12-11",
      end: "2027-01-10",
    });
  });

  it("31 日結帳：小月以月底結帳，下一期從隔天開始", () => {
    const b = { statementDay: 31 };
    expect(statementPeriod(b, "2026-02")).toMatchObject({ start: "2026-02-01", end: "2026-02-28" });
    expect(statementPeriod(b, "2026-03")).toMatchObject({ start: "2026-03-01", end: "2026-03-31" });
    expect(statementPeriod(b, "2026-04")).toMatchObject({ start: "2026-04-01", end: "2026-04-30" });
    expect(statementPeriod(b, "2026-01")).toMatchObject({ start: "2026-01-01", end: "2026-01-31" });
  });

  it("29、30 日結帳遇到 2 月（含閏年）", () => {
    expect(statementPeriod({ statementDay: 30 }, "2026-02")).toMatchObject({
      start: "2026-01-31",
      end: "2026-02-28",
    });
    expect(statementPeriod({ statementDay: 30 }, "2026-03")).toMatchObject({
      start: "2026-03-01",
      end: "2026-03-30",
    });
    expect(statementPeriod({ statementDay: 29 }, "2028-02")).toMatchObject({
      start: "2028-01-30",
      end: "2028-02-29",
    });
    expect(statementPeriod({ statementDay: 29 }, "2027-03")).toMatchObject({
      start: "2027-03-01",
      end: "2027-03-29",
    });
  });

  it("繳款日 31 遇到小月取月底，隔月繳也一樣", () => {
    expect(statementPeriod({ statementDay: 10, dueDay: 31 }, "2026-04").dueDate).toBe("2026-04-30");
    expect(statementPeriod({ statementDay: 31, dueDay: 30 }, "2026-01").dueDate).toBe("2026-02-28");
  });

  it("連續一年半的期間首尾相接，不重疊也不漏日", () => {
    for (const statementDay of [1, 5, 28, 29, 30, 31]) {
      let prev = statementPeriod({ statementDay }, "2027-12");
      for (let i = 1; i <= 18; i++) {
        const p = statementPeriod({ statementDay }, addMonths("2027-12", i));
        const next = new Date(`${prev.end}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        expect(p.start).toBe(next.toISOString().slice(0, 10));
        expect(p.start <= p.end).toBe(true);
        prev = p;
      }
    }
  });
});

describe("statementMonthOf", () => {
  it("結帳日當天屬於本期，隔天屬於下一期；12 月結帳後屬於隔年 1 月", () => {
    expect(statementMonthOf(5, "2026-03-05")).toBe("2026-03");
    expect(statementMonthOf(5, "2026-03-06")).toBe("2026-04");
    expect(statementMonthOf(25, "2026-12-26")).toBe("2027-01");
  });

  it("31 日結帳：小月月底屬於當月", () => {
    expect(statementMonthOf(31, "2026-02-28")).toBe("2026-02");
    expect(statementMonthOf(30, "2026-03-31")).toBe("2026-04");
  });
});

describe("listStatementMonths / defaultStatementMonth", () => {
  it("從最早一筆交易那期列到今天那期，新的在前", () => {
    const months = listStatementMonths(
      5,
      [{ date: "2026-10-20" }, { date: "2026-12-01" }],
      "2026-12-12",
    );
    expect(months).toEqual(["2027-01", "2026-12", "2026-11"]);
    // 今天 12/12 已過 12/5 結帳日，預設看剛結帳的 12 月帳單
    expect(defaultStatementMonth(5, months, "2026-12-12")).toBe("2026-12");
  });

  it("未來日期的交易讓清單延伸到那期", () => {
    // 今天 12/12 屬於 2027-01 那期（12/6–1/5）；2/6 已過 2 月結帳日，屬於 2027-03
    expect(listStatementMonths(5, [{ date: "2027-02-06" }], "2026-12-12")).toEqual([
      "2027-03",
      "2027-02",
      "2027-01",
    ]);
  });

  it("還沒有已結帳的期別時預設今天那期", () => {
    const months = listStatementMonths(5, [], "2026-12-12");
    expect(months).toEqual(["2027-01"]);
    expect(defaultStatementMonth(5, months, "2026-12-12")).toBe("2027-01");
  });
});

describe("statementFlows", () => {
  it("消費含支出與從卡片轉出；退款是收入；繳款是轉入；自轉不計；期間外不計", () => {
    const txs = [
      spend(1000, "2026-03-01"),
      tx({
        type: "transfer",
        amount: 500,
        accountId: "card",
        toAccountId: "cash",
        date: "2026-03-02",
      }),
      refund(200, "2026-03-03"),
      pay(800, "2026-03-04"),
      tx({
        type: "transfer",
        amount: 99,
        accountId: "card",
        toAccountId: "card",
        date: "2026-03-04",
      }),
      spend(7, "2026-03-06"),
      tx({ type: "expense", amount: 9, accountId: "bank", date: "2026-03-01" }),
    ];
    expect(statementFlows("card", txs, { start: "2026-02-06", end: "2026-03-05" })).toEqual({
      charges: 1500,
      credits: 200,
      payments: 800,
    });
  });

  it("跨幣別繳款以轉入金額計", () => {
    const txs = [pay(31500, "2026-03-01", { toAmount: 1000 })];
    expect(statementFlows("card", txs, { start: "2026-03-01", end: "2026-03-01" }).payments).toBe(
      1000,
    );
  });
});

describe("buildCreditCardStatement：一期卡費對帳無差額", () => {
  const account = card({ statementDay: 5, dueDay: 20, initialBalance: -300 });
  const txs = [
    // 上一期（2026-02：1/6–2/5）
    spend(2000, "2026-01-10"),
    pay(300, "2026-01-15"),
    // 本期（2026-03：2/6–3/5），結帳日當天的消費算本期
    pay(2000, "2026-02-18"),
    spend(1200, "2026-02-10"),
    spend(800, "2026-03-05"),
    refund(150, "2026-02-20"),
    // 下一期（2026-04：3/6–4/5）
    spend(500, "2026-03-06"),
    pay(1000, "2026-03-15"),
    pay(850, "2026-03-25"),
  ];

  it("期初欠款 + 本期消費 − 退款 − 繳款 = 期末欠款 = 結帳日餘額取負號", () => {
    const s = buildCreditCardStatement(account, txs, "2026-03", "2026-03-10");
    expect(s.openingDebt).toBe(2000); // 300 + 2000 − 300
    expect(s).toMatchObject({ charges: 2000, credits: 150, payments: 2000 });
    expect(s.closingDebt).toBe(s.openingDebt + s.charges - s.credits - s.payments);
    expect(s.closingDebt).toBe(1850);
    expect(s.closingDebt).toBe(-accountBalance(account, txs, { asOf: s.end }));
    expect(s.openingDebt).toBe(-accountBalance(account, txs, { asOf: "2026-02-05" }));
    expect(s.amountDue).toBe(1850);
  });

  it("已繳只算結帳日之後到下一期結帳日的繳款；繳清後未繳為 0", () => {
    const before = buildCreditCardStatement(account, txs, "2026-03", "2026-03-10");
    expect(before).toMatchObject({ paid: 1850, unpaid: 0, status: "paid" });

    const partial = buildCreditCardStatement(account, txs.slice(0, -1), "2026-03", "2026-03-18");
    expect(partial).toMatchObject({ paid: 1000, unpaid: 850, status: "unpaid" });

    const late = buildCreditCardStatement(account, txs.slice(0, -1), "2026-03", "2026-03-21");
    expect(late.status).toBe("overdue");
  });

  it("每一期的期末欠款等於下一期的期初欠款，連續對帳無差額", () => {
    const months = listStatementMonths(5, txs, "2026-04-10");
    for (const month of months) {
      const s = buildCreditCardStatement(account, txs, month, "2026-04-10");
      expect(s.closingDebt).toBe(s.openingDebt + s.charges - s.credits - s.payments);
      expect(s.closingDebt).toBe(-accountBalance(account, txs, { asOf: s.end }));
    }
    for (let i = 0; i + 1 < months.length; i++) {
      const later = buildCreditCardStatement(account, txs, months[i]!, "2026-04-10");
      const earlier = buildCreditCardStatement(account, txs, months[i + 1]!, "2026-04-10");
      expect(later.openingDebt).toBe(earlier.closingDebt);
    }
  });

  it("溢繳時本期應繳為 0、狀態為無需繳款", () => {
    const s = buildCreditCardStatement(
      card({ statementDay: 5, initialBalance: 1000 }),
      [spend(400, "2026-03-01")],
      "2026-03",
      "2026-03-10",
    );
    expect(s).toMatchObject({ closingDebt: -600, amountDue: 0, unpaid: 0, status: "nothing-due" });
  });

  it("還沒到結帳日：狀態為未結帳，金額是目前累計", () => {
    const s = buildCreditCardStatement(account, txs, "2026-04", "2026-03-20");
    expect(s.status).toBe("open");
    expect(s.closingDebt).toBe(1850 + 500 - 1850);
  });

  it("31 日結帳跨過 2 月：2/28 的消費算 2 月帳單，3/1 的算 3 月", () => {
    const c = card({ statementDay: 31, dueDay: 15 });
    const list = [spend(100, "2026-02-28"), spend(200, "2026-03-01"), pay(100, "2026-03-10")];
    const feb = buildCreditCardStatement(c, list, "2026-02", "2026-04-01");
    expect(feb).toMatchObject({
      end: "2026-02-28",
      dueDate: "2026-03-15",
      amountDue: 100,
      paid: 100,
      unpaid: 0,
    });
    const mar = buildCreditCardStatement(c, list, "2026-03", "2026-04-01");
    expect(mar).toMatchObject({ openingDebt: 100, charges: 200, payments: 100, closingDebt: 200 });
  });
});
