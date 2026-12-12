import { describe, expect, it } from "vitest";
import type { Transaction } from "../interface/ledger";
import { buildMonthlyLedger } from "./dailyGroups";
import { buildMonthGrid, dailyExpenseByDate, weekdayLabels, type CalendarCell } from "./calendar";

const inMonthDates = (weeks: CalendarCell[][]) =>
  weeks
    .flat()
    .filter((c) => c.inMonth)
    .map((c) => c.date);

/** 共通檢查：每週 7 格、日期逐日連續、當月每天剛好出現一次、首週與末週都含當月日期 */
function expectWellFormed(month: string, weeks: CalendarCell[][], weekStartsOn: 0 | 1) {
  const cells = weeks.flat();
  for (const w of weeks) expect(w).toHaveLength(7);
  for (let i = 1; i < cells.length; i++) {
    const prev = new Date(`${cells[i - 1].date}T00:00:00Z`).getTime();
    const cur = new Date(`${cells[i].date}T00:00:00Z`).getTime();
    expect(cur - prev).toBe(86_400_000);
  }
  // 每週第一格都是起始日
  for (const w of weeks) expect(new Date(`${w[0].date}T00:00:00Z`).getUTCDay()).toBe(weekStartsOn);
  const dates = inMonthDates(weeks);
  expect(dates.every((d) => d.startsWith(month))).toBe(true);
  expect(new Set(dates).size).toBe(dates.length);
  // 不多排一整週空白
  expect(weeks[0].some((c) => c.inMonth)).toBe(true);
  expect(weeks[weeks.length - 1].some((c) => c.inMonth)).toBe(true);
  // inMonth 只看日期前綴就要一致
  for (const c of cells) expect(c.inMonth).toBe(c.date.startsWith(month));
}

describe("buildMonthGrid（L03 月曆格子）", () => {
  it("週日起始：2026 年 12 月（月初週二、月底週四）", () => {
    const weeks = buildMonthGrid("2026-12", 0);
    expectWellFormed("2026-12", weeks, 0);
    expect(weeks).toHaveLength(5);
    expect(weeks[0].map((c) => c.date)).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
    ]);
    expect(inMonthDates(weeks)).toHaveLength(31);
    // 月底那週補的是隔年 1 月（跨年）
    expect(weeks[4].map((c) => c.date)).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("跨年：1 月首週補的是前一年 12 月", () => {
    const weeks = buildMonthGrid("2027-01", 0);
    expectWellFormed("2027-01", weeks, 0);
    // 2027-01-01 是週五
    expect(weeks[0].map((c) => c.date)).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    expect(weeks[0].slice(0, 5).every((c) => !c.inMonth)).toBe(true);
    expect(inMonthDates(weeks)).toHaveLength(31);
  });

  it("2 月平年 28 天、閏年 29 天", () => {
    expect(inMonthDates(buildMonthGrid("2026-02"))).toHaveLength(28);
    expect(inMonthDates(buildMonthGrid("2028-02"))).toHaveLength(29);
    expect(inMonthDates(buildMonthGrid("2028-02")).at(-1)).toBe("2028-02-29");
    // 世紀年：2100 不是閏年、2000 是
    expect(inMonthDates(buildMonthGrid("2100-02"))).toHaveLength(28);
    expect(inMonthDates(buildMonthGrid("2000-02"))).toHaveLength(29);
    for (const m of ["2026-02", "2028-02", "2100-02", "2000-02"]) {
      expectWellFormed(m, buildMonthGrid(m, 0), 0);
      expectWellFormed(m, buildMonthGrid(m, 1), 1);
    }
  });

  it("2 月 28 天且月初剛好是起始日時只有 4 週", () => {
    // 2026-02-01 是週日
    const weeks = buildMonthGrid("2026-02", 0);
    expect(weeks).toHaveLength(4);
    expect(weeks.flat().every((c) => c.inMonth)).toBe(true);
    // 同一個月以週一起始就要 5 週，首格是 1 月 26 日
    const mon = buildMonthGrid("2026-02", 1);
    expect(mon).toHaveLength(5);
    expect(mon[0][0].date).toBe("2026-01-26");
    expect(mon[0][6]).toEqual({ date: "2026-02-01", day: 1, inMonth: true });
  });

  it("月初是週日：週日起始時第一格就是 1 號", () => {
    // 2026-11-01 是週日
    const weeks = buildMonthGrid("2026-11", 0);
    expectWellFormed("2026-11", weeks, 0);
    expect(weeks[0][0]).toEqual({ date: "2026-11-01", day: 1, inMonth: true });
    expect(weeks).toHaveLength(5);
  });

  it("月初是週六：週日起始時 1 號在第一週最後一格，31 天的月要 6 週", () => {
    // 2026-08-01 是週六
    const weeks = buildMonthGrid("2026-08", 0);
    expectWellFormed("2026-08", weeks, 0);
    expect(weeks[0].slice(0, 6).every((c) => !c.inMonth)).toBe(true);
    expect(weeks[0][6]).toEqual({ date: "2026-08-01", day: 1, inMonth: true });
    expect(weeks).toHaveLength(6);
    expect(weeks[5][1]).toEqual({ date: "2026-08-31", day: 31, inMonth: true });
    expect(weeks[5][2]).toEqual({ date: "2026-09-01", day: 1, inMonth: false });
  });

  it("月底是週六：最後一格就是月底，不多補一週", () => {
    // 2026-10-31 是週六
    const weeks = buildMonthGrid("2026-10", 0);
    expectWellFormed("2026-10", weeks, 0);
    expect(weeks.at(-1)?.at(-1)).toEqual({ date: "2026-10-31", day: 31, inMonth: true });
  });

  it("週一起始時月初是週日排在第一週最後一格", () => {
    const weeks = buildMonthGrid("2026-11", 1);
    expectWellFormed("2026-11", weeks, 1);
    expect(weeks[0][6]).toEqual({ date: "2026-11-01", day: 1, inMonth: true });
    expect(weeks[0][0].date).toBe("2026-10-26");
  });

  it("連續 24 個月（含跨年）每個月都格式正確", () => {
    for (let y = 2026; y <= 2027; y++)
      for (let m = 1; m <= 12; m++) {
        const month = `${y}-${String(m).padStart(2, "0")}`;
        for (const ws of [0, 1] as const) {
          const weeks = buildMonthGrid(month, ws);
          expectWellFormed(month, weeks, ws);
          expect(weeks.length).toBeGreaterThanOrEqual(4);
          expect(weeks.length).toBeLessThanOrEqual(6);
        }
      }
  });
});

describe("weekdayLabels", () => {
  it("依起始日排列", () => {
    expect(weekdayLabels(0).join("")).toBe("日一二三四五六");
    expect(weekdayLabels(1).join("")).toBe("一二三四五六日");
  });
});

describe("dailyExpenseByDate", () => {
  const accounts = [
    { id: "twd", name: "現金", type: "cash", currency: "TWD", initialBalance: 0 },
    { id: "usd", name: "美元", type: "bank", currency: "USD", initialBalance: 0 },
  ] as never[];
  const tx = (p: Partial<Transaction>): Transaction =>
    ({
      id: Math.random().toString(36),
      type: "expense",
      accountId: "twd",
      amount: 100,
      date: "2026-12-01",
      createdAt: "",
      updatedAt: "",
      ...p,
    }) as Transaction;

  it("用主幣別當日小計：外幣用 baseAmount，轉帳、收入、缺匯率不計入，沒支出的日子不列", () => {
    const ledger = buildMonthlyLedger(
      [
        tx({ date: "2026-12-31", amount: 250 }),
        tx({ date: "2026-12-31", accountId: "usd", amount: 1000, baseAmount: 315 }),
        tx({ date: "2026-12-31", type: "transfer", toAccountId: "usd", amount: 9999 }),
        tx({ date: "2026-12-15", type: "income", amount: 5000 }),
        tx({ date: "2026-12-02", accountId: "usd", amount: 1000 }),
        tx({ date: "2026-12-01", amount: 80 }),
      ],
      accounts,
      "TWD",
    );
    expect([...dailyExpenseByDate(ledger.groups)]).toEqual([
      ["2026-12-31", 565],
      ["2026-12-01", 80],
    ]);
  });
});
