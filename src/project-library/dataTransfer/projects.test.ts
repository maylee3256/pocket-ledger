import { describe, expect, it } from "vitest";
import type { Account, Project, Transaction } from "../interface/ledger";
import {
  assertCanDeleteProject,
  formatProjectPeriod,
  isDateInProjectPeriod,
  PROJECT_NAME_MAX_LENGTH,
  ProjectInUseError,
  ProjectRuleError,
  selectableProjects,
  summarizeProject,
  validateProject,
} from "./projects";
import { sumIncomeExpenseInBase } from "./currency";

const project = (o: Partial<Project> & Pick<Project, "id">): Project => ({
  name: o.id,
  archived: false,
  ...o,
});

const tx = (o: Partial<Transaction> & Pick<Transaction, "id">): Transaction => ({
  type: "expense",
  amount: 100,
  accountId: "cash",
  categoryId: "food",
  date: "2026-12-01",
  createdAt: 0,
  updatedAt: 0,
  ...o,
});

const account = (id: string, currency: string): Account => ({
  id,
  name: id,
  type: "cash",
  currency,
  initialBalance: 0,
  archived: false,
  sortOrder: 0,
});

const accounts = [account("cash", "TWD"), account("card", "TWD"), account("usd", "USD")];
const opts = { accountsById: new Map(accounts.map((a) => [a.id, a])), primaryCurrency: "TWD" };

describe("summarizeProject：專案總額等於所屬交易加總", () => {
  const transactions: Transaction[] = [
    tx({ id: "hotel", projectId: "trip", amount: 12000, date: "2026-12-02" }),
    tx({ id: "food", projectId: "trip", amount: 850, accountId: "card", date: "2026-12-03" }),
    tx({
      id: "refund",
      projectId: "trip",
      type: "income",
      categoryId: "refund",
      amount: 500,
      date: "2026-12-04",
    }),
    // 轉帳：列入筆數、不計入收支
    tx({
      id: "atm",
      projectId: "trip",
      type: "transfer",
      categoryId: undefined,
      toAccountId: "card",
      amount: 3000,
      date: "2026-11-30",
    }),
    // 外幣有 baseAmount（T13）：換算後計入總額
    tx({
      id: "usd",
      projectId: "trip",
      accountId: "usd",
      amount: 2599,
      rate: "31.5",
      baseAmount: 819,
      date: "2026-12-05",
    }),
    // 舊外幣交易缺匯率：列入筆數、不計入總額
    tx({ id: "usd-old", projectId: "trip", accountId: "usd", amount: 1000, date: "2026-12-05" }),
    // 其他專案與沒有專案的交易不算
    tx({ id: "sofa", projectId: "home", amount: 30000 }),
    tx({ id: "daily", amount: 120 }),
  ];

  it("收入、支出、結餘換算主幣別後加總（外幣用 baseAmount），轉帳與缺匯率不計入", () => {
    const s = summarizeProject("trip", transactions, opts);
    expect(s).toMatchObject({ income: 500, expense: 12850 + 819, net: 500 - 12850 - 819 });
  });

  it("總額跟手動挑出所屬交易再加總一致", () => {
    const own = transactions.filter((t) => t.projectId === "trip");
    const s = summarizeProject("trip", transactions, opts);
    expect({ income: s.income, expense: s.expense, net: s.net }).toEqual(
      sumIncomeExpenseInBase(own, opts.accountsById, "TWD").summary,
    );
  });

  it("筆數含轉帳與外幣，另外標出轉帳與缺匯率未計入的筆數", () => {
    const s = summarizeProject("trip", transactions, opts);
    expect(s).toMatchObject({ count: 6, transferCount: 1, missingRateCount: 1 });
  });

  it("實際期間是所屬交易的第一天到最後一天（含轉帳）", () => {
    const s = summarizeProject("trip", transactions, opts);
    expect([s.firstDate, s.lastDate]).toEqual(["2026-11-30", "2026-12-05"]);
  });

  it("帳戶已不存在的收支不計入總額，算在未計入", () => {
    const s = summarizeProject(
      "trip",
      [tx({ id: "x", projectId: "trip", accountId: "gone" })],
      opts,
    );
    expect(s).toMatchObject({ expense: 0, count: 1, missingRateCount: 1 });
  });

  it("沒有交易時全為 0、沒有期間", () => {
    expect(summarizeProject("empty", transactions, opts)).toEqual({
      income: 0,
      expense: 0,
      net: 0,
      count: 0,
      transferCount: 0,
      missingRateCount: 0,
      firstDate: undefined,
      lastDate: undefined,
    });
  });

  it("不看專案起訖日期：期間外的所屬交易一樣計入", () => {
    const s = summarizeProject(
      "trip",
      [tx({ id: "a", projectId: "trip", date: "2020-01-01", amount: 7 })],
      opts,
    );
    expect(s.expense).toBe(7);
  });
});

describe("selectableProjects", () => {
  const projects = [
    project({ id: "old", startDate: "2025-01-01", archived: true }),
    project({ id: "nodate" }),
    project({ id: "a", startDate: "2026-01-01" }),
    project({ id: "b", startDate: "2026-06-01" }),
  ];

  it("排除封存，依開始日期新的在前，沒填日期的排後面", () => {
    expect(selectableProjects(projects).map((p) => p.id)).toEqual(["b", "a", "nodate"]);
  });

  it("keepId（編輯舊交易的原專案）已封存仍保留在選單", () => {
    expect(selectableProjects(projects, "old").map((p) => p.id)).toEqual([
      "b",
      "a",
      "nodate",
      "old",
    ]);
  });

  it("不改到輸入陣列的順序", () => {
    const copy = [...projects];
    selectableProjects(projects);
    expect(projects).toEqual(copy);
  });
});

describe("validateProject", () => {
  const existing = [project({ id: "trip", name: "東京旅行" })];

  it("名稱必填、不超過上限", () => {
    expect(() => validateProject(project({ id: "x", name: "  " }), existing)).toThrow(
      ProjectRuleError,
    );
    expect(() =>
      validateProject(project({ id: "x", name: "a".repeat(PROJECT_NAME_MAX_LENGTH + 1) }), []),
    ).toThrow(/最多/);
    expect(() =>
      validateProject(project({ id: "x", name: "a".repeat(PROJECT_NAME_MAX_LENGTH) }), []),
    ).not.toThrow();
  });

  it("名稱不能跟其他專案重複（忽略前後空白與大小寫）；改自己的名稱可以", () => {
    expect(() => validateProject(project({ id: "x", name: " 東京旅行 " }), existing)).toThrow(
      /已經有/,
    );
    expect(() =>
      validateProject(project({ id: "trip", name: "東京旅行" }), existing),
    ).not.toThrow();
    expect(() =>
      validateProject(project({ id: "x", name: "Trip" }), [project({ id: "y", name: "trip" })]),
    ).toThrow(/已經有/);
  });

  it("起訖日期可省略；都有時開始不能晚於結束，同一天可以", () => {
    expect(() => validateProject(project({ id: "x", startDate: "2026-12-01" }), [])).not.toThrow();
    expect(() =>
      validateProject(project({ id: "x", startDate: "2026-12-05", endDate: "2026-12-01" }), []),
    ).toThrow(/不能晚於/);
    expect(() =>
      validateProject(project({ id: "x", startDate: "2026-12-05", endDate: "2026-12-05" }), []),
    ).not.toThrow();
    expect(() => validateProject(project({ id: "x", endDate: "12/05" }), [])).toThrow(/格式/);
  });
});

describe("期間", () => {
  it("isDateInProjectPeriod 含頭含尾，沒填的一端不限", () => {
    const p = project({ id: "p", startDate: "2026-12-01", endDate: "2026-12-05" });
    expect(isDateInProjectPeriod(p, "2026-11-30")).toBe(false);
    expect(isDateInProjectPeriod(p, "2026-12-01")).toBe(true);
    expect(isDateInProjectPeriod(p, "2026-12-05")).toBe(true);
    expect(isDateInProjectPeriod(p, "2026-12-06")).toBe(false);
    expect(isDateInProjectPeriod(project({ id: "q", startDate: "2026-12-01" }), "2030-01-01")).toBe(
      true,
    );
    expect(isDateInProjectPeriod(project({ id: "r" }), "1999-01-01")).toBe(true);
  });

  it("formatProjectPeriod", () => {
    expect(formatProjectPeriod({ startDate: "2026-12-01", endDate: "2026-12-05" })).toBe(
      "2026-12-01 – 2026-12-05",
    );
    expect(formatProjectPeriod({ startDate: "2026-12-01" })).toBe("2026-12-01 起");
    expect(formatProjectPeriod({ endDate: "2026-12-05" })).toBe("至 2026-12-05");
    expect(formatProjectPeriod({})).toBeUndefined();
  });
});

describe("assertCanDeleteProject", () => {
  it("有交易時丟 ProjectInUseError，帶筆數", () => {
    expect(() => assertCanDeleteProject("trip", 2)).toThrow(ProjectInUseError);
    expect(() => assertCanDeleteProject("trip", 2)).toThrow(/2 筆交易/);
    expect(() => assertCanDeleteProject("trip", 0)).not.toThrow();
  });

  it("被週期規則或預算引用時拒絕", () => {
    expect(() => assertCanDeleteProject("trip", 0, { recurringCount: 1 })).toThrow(/1 個週期規則/);
    expect(() => assertCanDeleteProject("trip", 0, { budgetCount: 1 })).toThrow(/1 個預算/);
    expect(() =>
      assertCanDeleteProject("trip", 0, { recurringCount: 0, budgetCount: 0 }),
    ).not.toThrow();
  });
});
