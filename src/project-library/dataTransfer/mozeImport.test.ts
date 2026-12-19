import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createMemorySource } from "../fetcher/memorySource";
import type { Account, Category } from "../interface/ledger";
import { accountBalances } from "./balance";
import { buildDefaultCategories, DEFAULT_FEE_CATEGORY_ID } from "./defaultLedgerData";
import { summarizeDebts } from "./debts";
import {
  isEmptyMozeImport,
  MozeImportError,
  mozeRowKeys,
  pairMozeTransfers,
  parseMozeAmount,
  parseMozeCsv,
  parseMozeDate,
  parseMozeTime,
  planMozeImport,
  suggestMozeRates,
  type MozeImportExisting,
} from "./mozeImport";
import { sumIncomeExpense, todayISO } from "./transactions";

/** 從實際匯出檔的結構裁出、去識別化的小樣本（各記錄類型、同分鐘多組轉帳、換匯、手續費、外幣小數） */
const SAMPLE = readFileSync(resolve(__dirname, "fixtures/mozeExport.sample.csv"), "utf8");

const EMPTY: MozeImportExisting = { accounts: [], categories: [], projects: [], transactions: [] };

function plan(existing: MozeImportExisting = EMPTY, rates?: Map<string, string>) {
  let seq = 0;
  return planMozeImport(parseMozeCsv(SAMPLE), existing, {
    primaryCurrency: "TWD",
    newId: () => `id${++seq}`,
    now: 1000,
    rates,
  });
}

const byName = (accounts: readonly Account[], name: string) =>
  accounts.find((a) => a.name === name)!;
const categoryPath = (categories: readonly Category[], id: string | undefined) => {
  const c = categories.find((x) => x.id === id)!;
  const parent = categories.find((x) => x.id === c.parentId);
  return parent ? `${parent.name} › ${c.name}` : c.name;
};

describe("欄位解析", () => {
  it("parseMozeCsv：BOM、標題順序、空白列", () => {
    const rows = parseMozeCsv(SAMPLE);
    expect(rows).toHaveLength(30);
    expect(rows[0]).toMatchObject({ line: 2, fields: { 帳戶: "錢包", 記錄類型: "初始金額" } });
    const reordered = parseMozeCsv(
      "日期,金額,幣種,記錄類型,帳戶\n2024/01/01,-5,TWD,支出,現金\n,,,,\n",
    );
    expect(reordered).toHaveLength(1);
    expect(reordered[0].fields).toMatchObject({ 帳戶: "現金", 金額: "-5", 名稱: "" });
  });

  it("缺必要欄位時丟 MozeImportError", () => {
    expect(() => parseMozeCsv("日期,金額\n2024/01/01,1")).toThrow(MozeImportError);
    expect(() => parseMozeCsv('帳戶,幣種,記錄類型,金額,日期\n"壞')).toThrow(MozeImportError);
  });

  it("parseMozeAmount：正負號、外幣小數、超過位數四捨五入", () => {
    expect(parseMozeAmount("-120", "TWD")).toEqual({ amount: -120, rounded: false });
    expect(parseMozeAmount("-503.75", "HKD")).toEqual({ amount: -50375, rounded: false });
    expect(parseMozeAmount("2923.00", "HKD")).toEqual({ amount: 292300, rounded: false });
    expect(parseMozeAmount("", "TWD")).toEqual({ amount: 0, rounded: false });
    expect(parseMozeAmount("1,234", "TWD")).toEqual({ amount: 1234, rounded: false });
    expect(parseMozeAmount("10.5", "TWD")).toEqual({ amount: 11, rounded: true });
    expect(parseMozeAmount("-10.5", "TWD")).toEqual({ amount: -11, rounded: true });
    expect(parseMozeAmount("abc", "TWD")).toBeNull();
    expect(parseMozeAmount("-", "TWD")).toBeNull();
  });

  it("日期、時間", () => {
    expect(parseMozeDate("2023/01/01")).toBe("2023-01-01");
    expect(parseMozeDate("2023/1/5")).toBe("2023-01-05");
    expect(parseMozeDate("2023/02/30")).toBeNull();
    expect(parseMozeDate("")).toBeNull();
    expect(parseMozeTime("02:04")).toBe("02:04");
    expect(parseMozeTime("9:05")).toBe("09:05");
    expect(parseMozeTime("")).toBeUndefined();
    expect(parseMozeTime("25:00")).toBeNull();
  });
});

describe("轉帳配對", () => {
  it("同一分鐘多組、順序打亂時依金額配對；換匯依類別名稱配對", () => {
    const rows = parseMozeCsv(SAMPLE);
    const { pairs, unpaired } = pairMozeTransfers(rows);
    expect(unpaired).toEqual([]);
    const described = pairs.map(({ out, in: inn }) => [
      `${rows[out].fields.帳戶}${rows[out].fields.金額}`,
      `${rows[inn].fields.帳戶}${rows[inn].fields.金額}`,
    ]);
    expect(described).toEqual([
      ["銀行A-2000", "錢包2000"],
      ["銀行A-1200", "信用卡B1200"],
      ["銀行A-350", "信用卡B350"],
      ["銀行A-10000", "日幣帳戶46000"],
    ]);
  });

  it("找不到對應的列列為 unpaired", () => {
    const rows = parseMozeCsv(
      "帳戶,幣種,記錄類型,主類別,子類別,金額,日期,時間\nA,TWD,轉出,轉帳,轉帳,-5,2024/01/01,10:00\n",
    );
    expect(pairMozeTransfers(rows)).toEqual({ pairs: [], unpaired: [0] });
  });

  it("從換匯轉帳推算匯率（1 外幣 = ? 主幣別）", () => {
    expect(suggestMozeRates(parseMozeCsv(SAMPLE), "TWD")).toEqual(new Map([["JPY", "0.217391"]]));
  });
});

describe("planMozeImport：對應規則", () => {
  it("每個帳戶 × 幣種一個帳戶；同名多幣別時非主要幣別加上幣別；類型用名稱與信用卡繳款猜", () => {
    const { summary } = plan();
    expect(summary.newAccounts.map((a) => [a.name, a.currency, a.type, a.initialBalance])).toEqual([
      ["錢包", "TWD", "cash", 500],
      ["錢包 HKD", "HKD", "cash", 0],
      ["銀行A", "TWD", "bank", -1000],
      ["信用卡B", "TWD", "credit", 0],
      ["日幣帳戶", "JPY", "bank", 0],
      ["證券C", "TWD", "investment", 0],
      ["信用卡B HKD", "HKD", "credit", 0],
    ]);
    // 信用卡B 的 HKD 沒有自己的初始金額列：沒填匯率才另建，並提醒可以併回
    expect(summary.warnings).toContain(
      "「信用卡B」的 HKD 列沒有自己的初始金額，已另建「信用卡B HKD」；填 HKD 匯率可併回原帳戶",
    );
    expect(summary.warnings.join()).not.toContain("「錢包」的 HKD");
  });

  it("收支：分類照搬兩層；名稱、描述併入備註，標籤對應 T06 標籤；金額 0 的略過", () => {
    const { records, summary } = plan();
    const categories = records.categories;
    const salary = records.transactions.find((t) => t.type === "income" && t.amount === 50000)!;
    expect(categoryPath(categories, salary.categoryId)).toBe("收入 › 薪水");
    expect(salary.note).toBe("一月薪水");
    const tagName = (id: string) => summary.newTags.find((t) => t.id === id)?.name;
    expect(salary.tagIds?.map(tagName)).toEqual(["薪水"]);
    const train = records.transactions.find((t) => t.amount === 3000)!;
    expect(train).toMatchObject({ type: "expense", date: "2024-02-10", time: "09:15" });
    expect(train.note).toBeUndefined();
    expect(train.tagIds?.map(tagName)).toEqual(["出國", "東京"]);
    expect(records.tags).toEqual(summary.newTags);
    expect(train.projectId).toBe(summary.newProjects[0].id);
    // 名稱跟分類同名不重複寫進備註
    const meal = records.transactions.find((t) => t.amount === 120)!;
    expect(meal.note).toBeUndefined();
    expect(summary.skippedRows).toEqual([{ line: 31, reason: "金額為 0" }]);
  });

  it("紅利回饋記成收入，分類照搬", () => {
    const { records } = plan();
    const bonus = records.transactions.find((t) => t.amount === 88)!;
    expect(bonus.type).toBe("income");
    expect(categoryPath(records.categories, bonus.categoryId)).toBe("紅利回饋 › 紅利回饋");
  });

  it("餘額調整記成隱藏的餘額調整帳戶 → 該帳戶的轉帳，不計入收支、不建分類", () => {
    const { records, summary } = plan();
    expect(summary.adjustmentAccounts.map((a) => [a.name, a.type, a.currency])).toEqual([
      ["餘額調整", "adjustment", "TWD"],
    ]);
    expect(summary.newAccounts.map((a) => a.type)).not.toContain("adjustment");
    const adjust = records.transactions.find((t) => t.amount === 30000)!;
    expect(adjust).toMatchObject({
      type: "transfer",
      accountId: summary.adjustmentAccounts[0].id,
      toAccountId: byName(summary.newAccounts, "證券C").id,
    });
    expect(adjust.categoryId).toBeUndefined();
    expect(adjust.note).toBeUndefined();
    expect(records.categories.map((c) => c.name)).not.toContain("餘額調整");
    expect(sumIncomeExpense(records.transactions).income).toBe(50000 + 88);
    expect(summary.transactionCounts.adjustment).toBe(1);
  });

  it("轉帳：類別放備註、換匯存 toAmount；轉出方手續費掛 feeForTransferId，轉入方的記在轉入帳戶", () => {
    const { records, summary } = plan();
    const accounts = summary.newAccounts;
    const withdrawal = records.transactions.find(
      (t) =>
        t.type === "transfer" && t.amount === 2000 && t.toAccountId === byName(accounts, "錢包").id,
    )!;
    expect(withdrawal.note).toBe("提款");
    const outFee = records.transactions.find((t) => t.feeForTransferId === withdrawal.id)!;
    expect(outFee).toMatchObject({
      type: "expense",
      amount: 5,
      accountId: byName(accounts, "銀行A").id,
      note: "轉帳手續費",
    });
    const payment = records.transactions.find((t) => t.type === "transfer" && t.amount === 1200)!;
    expect(payment.note).toBe("信用卡繳款");
    const inFee = records.transactions.find((t) => t.type === "expense" && t.amount === 10)!;
    expect(inFee.accountId).toBe(byName(accounts, "信用卡B").id);
    expect(inFee.feeForTransferId).toBeUndefined();
    const exchange = records.transactions.find((t) => t.amount === 10000)!;
    expect(exchange).toMatchObject({ toAmount: 46000, note: "兌換" });
    expect(summary.transactionCounts).toEqual({
      expense: 6,
      income: 2,
      transfer: 4,
      debt: 6,
      fee: 2,
      adjustment: 1,
    });
  });

  it("應收應付：未指定對象分成應收、應付兩個；具名對象代墊與收款相抵（部分還款）", () => {
    const { records, summary } = plan();
    expect(summary.newCounterparties.map((a) => [a.name, a.type])).toEqual([
      ["未指定（應收）", "debt"],
      ["小明", "debt"],
      ["未指定（應付）", "debt"],
    ]);
    const debts = summarizeDebts(records.accounts, records.transactions);
    const outstanding = Object.fromEntries(debts.map((d) => [d.account.name, d.outstanding]));
    expect(outstanding).toEqual({ "未指定（應收）": 0, 小明: 200, "未指定（應付）": -3000 });
    const lend = records.transactions.find((t) => t.amount === 1330 && t.date === "2024-03-05")!;
    expect(lend.note).toBe("代墊・代付・幫同事代墊");
    // 借還款是轉帳，不計入收支
    expect(sumIncomeExpense(records.transactions.filter((t) => t.type === "transfer")).net).toBe(0);
  });

  it("完成條件：每個帳戶最後餘額與原 App 算法相同", async () => {
    const { records, balanceChecks } = plan();
    const source = createMemorySource();
    await source.importRecords(records);
    const accounts = await source.listAccounts();
    const balances = accountBalances(accounts, await source.listTransactions());
    const result = Object.fromEntries(accounts.map((a) => [a.name, balances.get(a.id)]));
    expect(result).toEqual({
      錢包: 2060,
      "錢包 HKD": -1250,
      銀行A: 39775,
      信用卡B: -52,
      日幣帳戶: 43000,
      證券C: 30000,
      "信用卡B HKD": -5660,
      餘額調整: -30000,
      "未指定（應收）": 0,
      小明: 200,
      "未指定（應付）": -3000,
    });
    expect(balanceChecks.every((c) => c.expected === c.actual)).toBe(true);
    expect(balanceChecks).toHaveLength(11);
  });

  it("填了匯率：沒有自己初始金額列的外幣列換算回原帳戶；有初始金額列的照舊另建", async () => {
    const { records, summary, balanceChecks } = plan(EMPTY, new Map([["HKD", "4.1"]]));
    const names = summary.newAccounts.map((a) => a.name);
    expect(names).not.toContain("信用卡B HKD");
    expect(names).toContain("錢包 HKD");
    expect(summary.warnings.join()).not.toContain("併回");
    expect(summary.convertedRows).toEqual([{ currency: "HKD", rate: "4.1", count: 1 }]);

    // HK$56.60 × 4.1 = 232.06 → 232，記在信用卡B（台幣），不另存 rate
    const card = byName(summary.newAccounts, "信用卡B");
    const converted = records.transactions.find((t) => t.note?.startsWith("HK$56.60 × 4.1"))!;
    expect(converted).toMatchObject({ type: "expense", amount: 232, accountId: card.id });
    expect(converted.rate).toBeUndefined();
    // 錢包 HKD 是真的外幣帳戶：收支存 rate／baseAmount
    const hkdMeal = records.transactions.find((t) => t.amount === 1250)!;
    expect(hkdMeal).toMatchObject({ rate: "4.1", baseAmount: 51 });

    const source = createMemorySource();
    await source.importRecords(records);
    const accounts = await source.listAccounts();
    const balances = accountBalances(accounts, await source.listTransactions());
    expect(balances.get(card.id)).toBe(-52 - 232);
    expect(balanceChecks.filter((c) => c.expected !== c.actual)).toEqual([]);

    // 再匯入同一份（不論填什麼匯率）：指紋用原始列，全部略過
    const existing = {
      accounts,
      categories: await source.listCategories(),
      projects: await source.listProjects(),
      transactions: await source.listTransactions(),
    };
    expect(isEmptyMozeImport(plan(existing, new Map([["HKD", "4.2"]])))).toBe(true);
  });

  it("換算回原帳戶的應收款項：往來對象跟著用帳戶幣別", () => {
    const csv = [
      "帳戶,幣種,記錄類型,主類別,子類別,金額,手續費,折扣,名稱,商家,日期,時間,專案,描述,標籤,對象",
      "旅遊卡,TWD,初始金額,,,0,,,,,,,,,,",
      "旅遊卡,KRW,應收款項,應收款項,代付,-7400,0,0,,,2025/08/01,12:00,,,,阿華",
    ].join("\n");
    const result = planMozeImport(parseMozeCsv(csv), EMPTY, {
      primaryCurrency: "TWD",
      newId: () => Math.random().toString(36),
      now: 0,
      rates: new Map([["KRW", "0.0225"]]),
    });
    expect(result.summary.newAccounts.map((a) => [a.name, a.currency])).toEqual([
      ["旅遊卡", "TWD"],
    ]);
    expect(result.summary.newCounterparties.map((a) => [a.name, a.currency])).toEqual([
      ["阿華", "TWD"],
    ]);
    // ₩7,400 × 0.0225 = 166.5 → 167
    expect(result.records.transactions[0]).toMatchObject({
      amount: 167,
      note: "₩7,400 × 0.0225・代墊・代付",
    });
    expect(result.balanceChecks.every((c) => c.expected === c.actual)).toBe(true);
  });

  it("同一個主類別有些列沒填子類別：那些交易放進「〇〇（其他）」子分類（有子分類的主分類不能記帳）", () => {
    const csv = [
      "帳戶,幣種,記錄類型,主類別,子類別,金額,手續費,折扣,名稱,商家,日期,時間,專案,描述,標籤,對象",
      "錢包,TWD,初始金額,,,0,,,,,,,,,,",
      "錢包,TWD,支出,餐飲,,-50,0,0,,,2025/08/01,12:00,,,,",
      "錢包,TWD,支出,餐飲,午餐,-120,0,0,,,2025/08/01,12:30,,,,",
      "錢包,TWD,支出,雜項,,-30,0,0,,,2025/08/01,13:00,,,,",
    ].join("\n");
    let seq = 0;
    const { records } = planMozeImport(parseMozeCsv(csv), EMPTY, {
      primaryCurrency: "TWD",
      newId: () => `id${++seq}`,
      now: 0,
    });
    const paths = records.transactions
      .map((t) => [t.amount, categoryPath(records.categories, t.categoryId)])
      .sort((x, y) => Number(x[0]) - Number(y[0]));
    expect(paths).toEqual([
      [30, "雜項"],
      [50, "餐飲 › 餐飲（其他）"],
      [120, "餐飲 › 午餐"],
    ]);
  });

  it("給匯率時外幣收支存 rate／baseAmount，新外幣帳戶設估值匯率", () => {
    const { records, summary } = plan(
      EMPTY,
      new Map([
        ["JPY", "0.2"],
        ["TWD", "1"],
      ]),
    );
    const train = records.transactions.find((t) => t.amount === 3000)!;
    expect(train).toMatchObject({ rate: "0.2", baseAmount: 600 });
    // R08：估值匯率記成一筆以匯入日（options.now 的當地日期）為日期的紀錄
    expect(byName(summary.newAccounts, "日幣帳戶")).toMatchObject({
      exchangeRates: [{ date: todayISO(new Date(1000)), rate: "0.2" }],
    });
    expect(byName(summary.newAccounts, "日幣帳戶")).not.toHaveProperty("exchangeRate");
    expect(summary.warnings.join()).toContain("HKD");
    expect(summary.warnings.join()).not.toContain("JPY");
  });

  it("沿用既有的同名帳戶、分類（含 F04 手續費分類）與專案", () => {
    const wallet: Account = {
      id: "w",
      name: "錢包",
      type: "cash",
      currency: "TWD",
      initialBalance: 500,
      archived: false,
      sortOrder: 0,
    };
    const { records, summary } = plan({
      accounts: [wallet],
      categories: buildDefaultCategories(),
      projects: [{ id: "p", name: "旅行", archived: false }],
      transactions: [],
    });
    expect(summary.newAccounts.map((a) => a.name)).not.toContain("錢包");
    expect(records.transactions.filter((t) => t.accountId === "w").length).toBeGreaterThan(0);
    expect(summary.newProjects).toEqual([]);
    expect(records.transactions.find((t) => t.amount === 3000)!.projectId).toBe("p");
    expect(records.transactions.find((t) => t.feeForTransferId)!.categoryId).toBe(
      DEFAULT_FEE_CATEGORY_ID,
    );
    // 新帳戶接在既有帳戶的 sortOrder 後面
    expect(Math.min(...summary.newAccounts.map((a) => a.sortOrder))).toBe(1);
  });
});

describe("避免重複匯入", () => {
  it("完全相同的兩列各有不同指紋；指紋只跟內容有關", () => {
    const rows = parseMozeCsv(SAMPLE);
    const keys = mozeRowKeys(rows);
    expect(keys[6]).not.toBe(keys[7]);
    expect(keys[6].replace(/#\d+$/, "")).toBe(keys[7].replace(/#\d+$/, ""));
    expect(new Set(keys).size).toBe(keys.length);
    // 前面多一列新資料，原本的列指紋不變
    expect(mozeRowKeys(rows.slice(1))).toEqual(keys.slice(1));
  });

  it("再匯入同一份：沒有任何新資料，略過的列數正確", async () => {
    const source = createMemorySource();
    await source.importRecords(plan().records);
    const existing = {
      accounts: await source.listAccounts(),
      categories: await source.listCategories(),
      projects: await source.listProjects(),
      transactions: await source.listTransactions(),
    };
    const again = plan(existing);
    expect(isEmptyMozeImport(again)).toBe(true);
    // 30 列 − 6 列初始金額 − 1 列金額 0
    expect(again.summary.duplicateRowCount).toBe(23);
  });

  it("之後的匯出檔多了新的列：只匯入新的", async () => {
    const source = createMemorySource();
    await source.importRecords(plan().records);
    const existing = {
      accounts: await source.listAccounts(),
      categories: await source.listCategories(),
      projects: await source.listProjects(),
      transactions: await source.listTransactions(),
    };
    const newer = `${SAMPLE}錢包,TWD,支出,飲食,三餐,-90,0,0,,,2024/05/01,12:00,,,,\r\n`;
    const result = planMozeImport(parseMozeCsv(newer), existing, {
      primaryCurrency: "TWD",
      newId: () => "new",
      now: 0,
    });
    expect(result.records.transactions).toHaveLength(1);
    expect(result.records.transactions[0]).toMatchObject({
      amount: 90,
      accountId: byName(existing.accounts, "錢包").id,
    });
    expect(result.records.accounts).toEqual([]);
    expect(result.records.categories).toEqual([]);
  });
});
