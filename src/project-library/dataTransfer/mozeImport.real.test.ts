/**
 * D04 完成條件「樣本檔筆數與金額一致」：用使用者的實際匯出檔驗證。
 * 檔案含真實個資，只放在主 repo 的 docs/（已 gitignore，worktree 裡沒有），所以用絕對路徑讀；
 * 不複製進測試資料；檔案不存在（例如別台電腦、CI）時整組 skip。
 * 測試只比對數字、不印任何帳戶名稱或備註。
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMemorySource } from "../fetcher/memorySource";
import type { CurrencyCode } from "../interface/ledger";
import { accountBalances } from "./balance";
import { convertAmount } from "./currency";
import { minorDigits } from "./money";
import { parseMozeCsv, planMozeImport, suggestMozeRates, type MozeRow } from "./mozeImport";

const SAMPLE = "/Users/may/Desktop/Project/Tools/pocket-ledger/docs/MOZE_20261212_004358.csv";
/** 台幣帳戶裡有外幣列、但沒有該外幣初始金額列的帳戶（使用者確認過的兩個） */
const MIXED_ACCOUNTS = ["國泰 Cube", "旅遊基金"];
const NET_TYPES = new Set(["支出", "收入", "紅利回饋", "餘額調整"]);

/** 測試自己的十進位解析（不共用被測程式），金額 → 最小單位 */
function minor(value: string, currency: string): number {
  if (!value) return 0;
  const negative = value.startsWith("-");
  const [int, frac = ""] = value.replace(/^[+-]/, "").split(".");
  const digits = minorDigits(currency);
  const n = Number(int + frac.padEnd(digits, "0").slice(0, digits));
  return negative ? -n : n;
}

describe.skipIf(!existsSync(SAMPLE))("D04 實際匯出檔", () => {
  const text = existsSync(SAMPLE) ? readFileSync(SAMPLE, "utf8") : "";
  let seq = 0;
  const plan = (rates?: ReadonlyMap<CurrencyCode, string>) =>
    planMozeImport(
      parseMozeCsv(text),
      { accounts: [], categories: [], projects: [], transactions: [] },
      { primaryCurrency: "TWD", newId: () => `id${++seq}`, now: 0, rates },
    );
  /** 匯入畫面的預設值（檔案中最近一次換匯），KRW 沒有換匯紀錄就用手填的值 */
  const rates = () => {
    const suggested = suggestMozeRates(parseMozeCsv(text), "TWD");
    return new Map([
      ...suggested,
      ["HKD", suggested.get("HKD") ?? "4.1"],
      ["KRW", suggested.get("KRW") ?? "0.0225"],
    ]);
  };
  /** 「帳戶|幣種」裡，主要幣別是 TWD、沒有自己初始金額列的外幣（有匯率時會換算回原帳戶） */
  const mergedKeys = (rows: readonly MozeRow[], given: ReadonlyMap<string, string>) => {
    const main = new Map<string, string>();
    const initial = new Set<string>();
    for (const r of rows) {
      if (r.fields.記錄類型 !== "初始金額") continue;
      initial.add(`${r.fields.帳戶}|${r.fields.幣種}`);
      if (!main.has(r.fields.帳戶)) main.set(r.fields.帳戶, r.fields.幣種);
    }
    for (const r of rows) if (!main.has(r.fields.帳戶)) main.set(r.fields.帳戶, r.fields.幣種);
    return new Set(
      rows
        .filter(
          (r) =>
            r.fields.幣種 !== "TWD" &&
            main.get(r.fields.帳戶) === "TWD" &&
            !initial.has(`${r.fields.帳戶}|${r.fields.幣種}`) &&
            given.has(r.fields.幣種),
        )
        .map((r) => `${r.fields.帳戶}|${r.fields.幣種}`),
    );
  };
  /** 換算後的台幣金額：收支用淨額換算一次，其他各欄各自換算（跟匯入後每筆交易一致） */
  const convertedSum = (r: MozeRow, rate: string) => {
    const c = r.fields.幣種;
    const conv = (v: number) => convertAmount(v, c, rate, "TWD")!;
    const a = minor(r.fields.金額, c);
    const f = minor(r.fields.手續費, c);
    const d = minor(r.fields.折扣, c);
    return NET_TYPES.has(r.fields.記錄類型) ? conv(a + f + d) : conv(a) + conv(f) + conv(d);
  };

  it("每一列都有去處：筆數一致（填了匯率）", () => {
    const rows = parseMozeCsv(text);
    const given = rates();
    const { summary, records } = plan(given);
    const count = (type: string) => rows.filter((r) => r.fields.記錄類型 === type).length;

    expect(summary.rowCount).toBe(rows.length);
    expect(summary.skippedRows.filter((s) => s.reason !== "金額為 0")).toEqual([]);
    expect(summary.duplicateRowCount).toBe(0);
    const zeroRows = summary.skippedRows.length;

    const { expense, income, transfer, debt, fee, adjustment } = summary.transactionCounts;
    // 收支類與餘額調整的列（金額為 0 的略過）
    expect(expense + income + adjustment + zeroRows).toBe(
      count("支出") + count("收入") + count("紅利回饋") + count("餘額調整"),
    );
    // 轉出、轉入全部兩兩配對
    expect(transfer * 2).toBe(count("轉出") + count("轉入"));
    expect(debt).toBe(count("應收款項") + count("應付款項"));
    // 有手續費的轉帳列各多一筆手續費支出
    expect(fee).toBe(
      rows.filter(
        (r) =>
          (r.fields.記錄類型 === "轉出" || r.fields.記錄類型 === "轉入") &&
          minor(r.fields.手續費, r.fields.幣種) !== 0,
      ).length,
    );
    expect(records.transactions).toHaveLength(
      expense + income + transfer + debt + fee + adjustment,
    );
    // 每個「帳戶 × 幣種」一個帳戶，換算回原帳戶的外幣不另建
    const keys = new Set(rows.map((r) => `${r.fields.帳戶}|${r.fields.幣種}`));
    const merged = mergedKeys(rows, given);
    expect(merged.size).toBeGreaterThan(0);
    expect(summary.newAccounts).toHaveLength(keys.size - merged.size);
    expect(summary.convertedRows.reduce((n, c) => n + c.count, 0)).toBe(
      rows.filter((r) => merged.has(`${r.fields.帳戶}|${r.fields.幣種}`)).length,
    );
  });

  it("填了 HKD、KRW 匯率：台幣帳戶的外幣列換算回原帳戶，餘額 = TWD 列加總 + 換算後外幣列", async () => {
    const rows = parseMozeCsv(text);
    const given = rates();
    const { records, summary, balanceChecks } = plan(given);
    const source = createMemorySource();
    await source.importRecords(records);
    const balances = accountBalances(await source.listAccounts(), await source.listTransactions());

    for (const name of MIXED_ACCOUNTS) {
      const own = rows.filter((r) => r.fields.帳戶 === name);
      const foreign = own.filter((r) => r.fields.幣種 !== "TWD");
      expect(foreign.length, "這個帳戶要有外幣列").toBeGreaterThan(0);
      expect(
        summary.newAccounts.filter((a) => a.name.startsWith(name) && a.currency !== "TWD"),
      ).toEqual([]);
      const twd = summary.newAccounts.find((a) => a.name === name && a.currency === "TWD");
      expect(twd).toBeDefined();
      const expected =
        own
          .filter((r) => r.fields.幣種 === "TWD")
          .reduce(
            (sum, r) =>
              sum +
              minor(r.fields.金額, "TWD") +
              minor(r.fields.手續費, "TWD") +
              minor(r.fields.折扣, "TWD"),
            0,
          ) + foreign.reduce((sum, r) => sum + convertedSum(r, given.get(r.fields.幣種)!), 0);
      expect(balances.get(twd!.id)).toBe(expected);
    }
    expect(summary.warnings.join()).not.toContain("併回");
    expect(balanceChecks.filter((c) => c.expected !== c.actual)).toEqual([]);
  });

  it("餘額調整改成轉帳：2025-08 的收入不含餘額調整的 2,625,000", () => {
    const rows = parseMozeCsv(text);
    const given = rates();
    const { records, summary } = plan(given);
    const inAugust = (r: MozeRow) => r.fields.日期.startsWith("2025/08/");
    const adjustments = rows.filter((r) => inAugust(r) && r.fields.記錄類型 === "餘額調整");
    expect(
      adjustments.reduce((sum, r) => sum + Math.abs(minor(r.fields.金額, r.fields.幣種)), 0),
    ).toBe(2_625_000);

    const twdIds = new Set(
      [...summary.newAccounts, ...summary.adjustmentAccounts]
        .filter((a) => a.currency === "TWD")
        .map((a) => a.id),
    );
    const income = records.transactions
      .filter((t) => t.type === "income" && t.date.startsWith("2025-08") && twdIds.has(t.accountId))
      .reduce((sum, t) => sum + t.amount, 0);
    // 獨立算：當月 TWD（含換算回台幣帳戶的外幣列）淨額為正的收支列
    const merged = mergedKeys(rows, given);
    const expectedIncome = rows
      .filter((r) => inAugust(r) && ["支出", "收入", "紅利回饋"].includes(r.fields.記錄類型))
      .map((r) => {
        const c = r.fields.幣種;
        if (c === "TWD")
          return minor(r.fields.金額, c) + minor(r.fields.手續費, c) + minor(r.fields.折扣, c);
        if (merged.has(`${r.fields.帳戶}|${c}`)) return convertedSum(r, given.get(c)!);
        return 0;
      })
      .filter((net) => net > 0)
      .reduce((sum, net) => sum + net, 0);
    expect(income).toBe(expectedIncome);

    // 餘額調整全是跟餘額調整帳戶之間的轉帳
    const adjustmentIds = new Set(summary.adjustmentAccounts.map((a) => a.id));
    const adjustmentTx = records.transactions.filter(
      (t) => adjustmentIds.has(t.accountId) || adjustmentIds.has(t.toAccountId ?? ""),
    );
    expect(adjustmentTx.every((t) => t.type === "transfer")).toBe(true);
    expect(adjustmentTx).toHaveLength(summary.transactionCounts.adjustment);
  });

  it("沒填匯率：各帳戶最後餘額與原 App 的算法相同（金額 + 手續費 + 折扣，含初始金額）", async () => {
    const rows = parseMozeCsv(text);
    const { records, balanceChecks, summary } = plan();

    // 寫進資料來源再讀回來算，確認通過寫入驗證、整批存得進去
    const source = createMemorySource();
    await source.importRecords(records);
    const accounts = await source.listAccounts();
    const balances = accountBalances(accounts, await source.listTransactions());

    // 獨立依原 App 規則加總
    const expected = new Map<string, number>();
    for (const r of rows as MozeRow[]) {
      const key = `${r.fields.帳戶}|${r.fields.幣種}`;
      const c = r.fields.幣種;
      expected.set(
        key,
        (expected.get(key) ?? 0) +
          minor(r.fields.金額, c) +
          minor(r.fields.手續費, c) +
          minor(r.fields.折扣, c),
      );
    }
    // 帳戶名稱：同名多幣別時非主要幣別加上「 幣別」
    const byNameCurrency = new Map(
      summary.newAccounts.map((a) => [`${a.name}|${a.currency}`, a.id]),
    );
    let checked = 0;
    for (const [key, value] of expected) {
      const [name, currency] = key.split("|");
      const id =
        byNameCurrency.get(`${name}|${currency}`) ??
        byNameCurrency.get(`${name} ${currency}|${currency}`);
      expect(id, "每個帳戶 × 幣種都要有對應帳戶").toBeDefined();
      expect(balances.get(id!)).toBe(value);
      checked += 1;
    }
    expect(checked).toBe(expected.size);

    // 應收應付：對象未結金額 = −(應收款項、應付款項金額加總)，依幣別
    const debtExpected = new Map<string, number>();
    for (const r of rows) {
      const type = r.fields.記錄類型;
      if (type !== "應收款項" && type !== "應付款項") continue;
      const key = `${type}|${r.fields.幣種}`;
      debtExpected.set(key, (debtExpected.get(key) ?? 0) - minor(r.fields.金額, r.fields.幣種));
    }
    for (const [key, value] of debtExpected) {
      const [type, currency] = key.split("|");
      const name = type === "應收款項" ? "未指定（應收）" : "未指定（應付）";
      const cp = summary.newCounterparties.find((a) => a.name === name && a.currency === currency);
      expect(balances.get(cp!.id)).toBe(value);
    }

    // 計畫內附的對照也全部相符（畫面上顯示的就是這份）
    expect(balanceChecks.filter((c) => c.expected !== c.actual)).toEqual([]);
  });

  it("再匯入同一份：全部略過，不新增任何資料", async () => {
    const source = createMemorySource();
    await source.importRecords(plan().records);
    const existing = {
      accounts: await source.listAccounts(),
      categories: await source.listCategories(),
      projects: await source.listProjects(),
      transactions: await source.listTransactions(),
    };
    const again = planMozeImport(parseMozeCsv(text), existing, {
      primaryCurrency: "TWD",
      newId: () => `again${++seq}`,
      now: 0,
    });
    expect(again.records.accounts).toEqual([]);
    expect(again.records.categories).toEqual([]);
    expect(again.records.projects).toEqual([]);
    expect(again.records.transactions).toEqual([]);
    expect(again.summary.duplicateRowCount + again.summary.skippedRows.length).toBe(
      parseMozeCsv(text).filter((r) => r.fields.記錄類型 !== "初始金額").length,
    );
  });
});
