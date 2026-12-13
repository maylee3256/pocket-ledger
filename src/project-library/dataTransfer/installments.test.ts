import { describe, expect, it } from "vitest";
import type { Transaction } from "../interface/ledger";
import {
  buildInstallments,
  groupInstallments,
  installmentDates,
  installmentLabel,
  installmentTemplate,
  InstallmentRuleError,
  paidInstallmentCount,
  splitInstallments,
} from "./installments";
import { describeTransaction } from "./dailyGroups";
import { parseAmount } from "./money";

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

const template = (o: Partial<Transaction> = {}): Transaction => ({
  id: "g1",
  type: "expense",
  amount: 10000,
  accountId: "card",
  categoryId: "shopping",
  date: "2026-01-31",
  note: "手機",
  createdAt: 1,
  updatedAt: 1,
  ...o,
});

describe("splitInstallments", () => {
  it("各期加總等於總額，尾差放最後一期", () => {
    expect(splitInstallments(10000, 3)).toEqual([3333, 3333, 3334]);
    expect(splitInstallments(100, 6)).toEqual([16, 16, 16, 16, 16, 20]);
    expect(splitInstallments(1200, 12)).toEqual(Array(12).fill(100));
  });

  it("大量組合都加總等於總額、每期都是整數、只有最後一期不同", () => {
    for (const total of [2, 7, 99, 1001, 29_999, 123_456_789]) {
      for (const count of [2, 3, 5, 6, 7, 12, 24, 36]) {
        if (total < count) continue;
        const parts = splitInstallments(total, count);
        expect(parts).toHaveLength(count);
        expect(sum(parts)).toBe(total);
        expect(parts.every((p) => Number.isSafeInteger(p) && p > 0)).toBe(true);
        expect(new Set(parts.slice(0, -1)).size).toBeLessThanOrEqual(1);
        expect(parts[count - 1]).toBeGreaterThanOrEqual(parts[0]);
      }
    }
  });

  it("外幣依最小單位切分：USD 到分、JPY 到円", () => {
    const usd = parseAmount("100.00", "USD")!; // 10000 分
    const parts = splitInstallments(usd, 3);
    expect(parts).toEqual([3333, 3333, 3334]); // $33.33、$33.33、$33.34
    expect(sum(parts)).toBe(usd);
    const jpy = parseAmount("10000", "JPY")!;
    expect(splitInstallments(jpy, 3)).toEqual([3333, 3333, 3334]);
  });

  it("不合法的期數或總額丟錯", () => {
    expect(() => splitInstallments(100, 0)).toThrow(InstallmentRuleError);
    expect(() => splitInstallments(10.5, 2)).toThrow(InstallmentRuleError);
  });
});

describe("installmentDates", () => {
  it("月底起的分期：2 月記在月底，3 月回到 31 日", () => {
    expect(installmentDates("2026-01-31", 4)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
    expect(installmentDates("2027-12-31", 3)).toEqual(["2027-12-31", "2028-01-31", "2028-02-29"]);
  });

  it("一般日期每月同一天、跨年", () => {
    expect(installmentDates("2026-11-15", 3)).toEqual(["2026-11-15", "2026-12-15", "2027-01-15"]);
  });
});

describe("buildInstallments", () => {
  it("產生每一期：id、期數、日期、金額；加總等於總額", () => {
    const { transactions, deleteIds } = buildInstallments(template({ time: "10:00" }), 3, {
      now: 5,
    });
    expect(deleteIds).toEqual([]);
    expect(transactions.map((t) => t.id)).toEqual(["g1#1", "g1#2", "g1#3"]);
    expect(transactions.map((t) => t.amount)).toEqual([3333, 3333, 3334]);
    expect(transactions.map((t) => t.date)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(transactions.map((t) => t.installment)).toEqual([
      { groupId: "g1", index: 1, count: 3 },
      { groupId: "g1", index: 2, count: 3 },
      { groupId: "g1", index: 3, count: 3 },
    ]);
    expect(transactions[0]).toMatchObject({ note: "手機", categoryId: "shopping", updatedAt: 5 });
    expect(transactions[0].time).toBeUndefined();
  });

  it("外幣分期：主幣別金額也是切總額換算的結果，加總不變", () => {
    const { transactions } = buildInstallments(
      template({ accountId: "usd", amount: 10000, rate: "31.5", baseAmount: 3150 }),
      3,
    );
    expect(transactions.map((t) => t.amount)).toEqual([3333, 3333, 3334]);
    expect(transactions.map((t) => t.baseAmount)).toEqual([1050, 1050, 1050]);
    expect(sum(transactions.map((t) => t.baseAmount!))).toBe(3150);
    expect(transactions.every((t) => t.rate === "31.5")).toBe(true);
  });

  it("整組修改：期數變少時多的列入刪除，同一期保留 createdAt", () => {
    const first = buildInstallments(template(), 6, { now: 1 }).transactions;
    const edited = installmentTemplate(groupInstallments(first)[0]);
    const { transactions, deleteIds } = buildInstallments(
      { ...edited, amount: 9000, createdAt: 99 },
      3,
      { existing: first, now: 2 },
    );
    expect(transactions.map((t) => t.id)).toEqual(["g1#1", "g1#2", "g1#3"]);
    expect(transactions.map((t) => t.amount)).toEqual([3000, 3000, 3000]);
    expect(transactions.every((t) => t.createdAt === 1)).toBe(true);
    expect(deleteIds).toEqual(["g1#4", "g1#5", "g1#6"]);
  });

  it("轉帳、期數超出範圍、總額小於期數都不行", () => {
    expect(() => buildInstallments(template({ type: "transfer" }), 3)).toThrow(/收入或支出/);
    expect(() => buildInstallments(template(), 1)).toThrow(/期數/);
    expect(() => buildInstallments(template(), 61)).toThrow(/期數/);
    expect(() => buildInstallments(template({ amount: 2 }), 3)).toThrow(/總額太小/);
  });
});

describe("groupInstallments / installmentTemplate", () => {
  it("依組分好，總額是現存各期加總，範本回到總額與第一期日期", () => {
    const a = buildInstallments(template(), 3).transactions;
    const b = buildInstallments(
      template({ id: "g2", amount: 500, date: "2026-06-01" }),
      2,
    ).transactions;
    const plain = template({ id: "plain" });
    const groups = groupInstallments([b[1], plain, ...a, b[0]]);
    expect(groups.map((g) => g.groupId)).toEqual(["g2", "g1"]);
    expect(groups[1]).toMatchObject({
      total: 10000,
      count: 3,
      firstDate: "2026-01-31",
      lastDate: "2026-03-31",
    });
    expect(paidInstallmentCount(groups[1], "2026-02-28")).toBe(2);

    const t = installmentTemplate(groups[1]);
    expect(t).toMatchObject({ id: "g1", amount: 10000, date: "2026-01-31", note: "手機" });
    expect(t.installment).toBeUndefined();
  });

  it("期數標示", () => {
    expect(installmentLabel({ installment: { groupId: "g", index: 2, count: 6 } })).toBe(
      "分期 2/6",
    );
    expect(installmentLabel({})).toBeUndefined();
  });

  it("明細列表在帳戶後面標出第幾期", () => {
    const [tx] = buildInstallments(template(), 6).transactions;
    const d = describeTransaction(
      tx,
      new Map([
        [
          "card",
          {
            id: "card",
            name: "信用卡",
            type: "credit",
            currency: "TWD",
            initialBalance: 0,
            archived: false,
            sortOrder: 0,
          },
        ],
      ]),
      new Map(),
      new Map(),
    );
    expect(d.accountLabel).toBe("信用卡・分期 1/6");
  });
});
