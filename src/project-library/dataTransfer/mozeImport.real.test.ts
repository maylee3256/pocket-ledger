/**
 * D04 完成條件「樣本檔筆數與金額一致」：用使用者的實際匯出檔驗證。
 * 檔案含真實個資，只放在本機 docs/，不複製進測試資料；檔案不存在（例如別台電腦、CI）時整組 skip。
 * 測試只印數字、不印任何帳戶名稱或備註。
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createMemorySource } from "../fetcher/memorySource";
import { accountBalances } from "./balance";
import { minorDigits } from "./money";
import { parseMozeCsv, planMozeImport, type MozeRow } from "./mozeImport";

const SAMPLE = resolve(__dirname, "../../../docs/MOZE_20261212_004358.csv");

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
  const plan = () =>
    planMozeImport(
      parseMozeCsv(text),
      { accounts: [], categories: [], projects: [], transactions: [] },
      { primaryCurrency: "TWD", newId: () => `id${++seq}`, now: 0 },
    );

  it("每一列都有去處：筆數一致", () => {
    const rows = parseMozeCsv(text);
    const { summary, records } = plan();
    const count = (type: string) => rows.filter((r) => r.fields.記錄類型 === type).length;

    expect(summary.rowCount).toBe(rows.length);
    expect(summary.skippedRows.filter((s) => s.reason !== "金額為 0")).toEqual([]);
    expect(summary.duplicateRowCount).toBe(0);
    const zeroRows = summary.skippedRows.length;

    const { expense, income, transfer, debt, fee } = summary.transactionCounts;
    // 收支類的列（金額為 0 的略過）
    expect(expense + income + zeroRows).toBe(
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
    expect(records.transactions).toHaveLength(expense + income + transfer + debt + fee);
    // 每個「帳戶 × 幣種」一個帳戶
    const keys = new Set(rows.map((r) => `${r.fields.帳戶}|${r.fields.幣種}`));
    expect(summary.newAccounts).toHaveLength(keys.size);
  });

  it("各帳戶最後餘額與原 App 的算法相同（金額 + 手續費 + 折扣，含初始金額）", async () => {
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
