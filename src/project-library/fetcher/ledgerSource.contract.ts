import { beforeEach, describe, expect, it } from "vitest";
import { BackupFormatError } from "../dataTransfer/backupMigration";
import backupV1 from "../dataTransfer/fixtures/ledgerBackup.v1.json";
import { CategoryInUseError, CategoryRuleError } from "../dataTransfer/categories";
import { ProjectInUseError } from "../dataTransfer/projects";
import { LedgerIntegrityError } from "../dataTransfer/ledgerIntegrity";
import type {
  Account,
  Budget,
  Category,
  LedgerBackup,
  Project,
  RecurringRule,
  Tag,
  Transaction,
} from "../interface/ledger";
import type { LedgerSource, TransactionQuery } from "./LedgerSource";
import { LEDGER_BACKUP_FORMAT_VERSION } from "./ledgerSchema";

/**
 * LedgerSource 的共用介面測試。每種實作在自己的 *.test.ts 呼叫一次，
 * 保證記憶體版（測試替身）與 Dexie 版（正式）行為一致。
 * factory 每次都要回傳全新、空的資料來源。
 */
export function runLedgerSourceContract(
  name: string,
  factory: () => LedgerSource | Promise<LedgerSource>,
): void {
  describe(`LedgerSource 介面：${name}`, () => {
    let source: LedgerSource;

    beforeEach(async () => {
      source = await factory();
    });

    describe("帳戶", () => {
      it("新資料來源是空的", async () => {
        expect(await source.listAccounts()).toEqual([]);
      });

      it("存入後可讀回，依 sortOrder 排序", async () => {
        await source.saveAccount(account({ id: "b", sortOrder: 2 }));
        await source.saveAccount(account({ id: "a", sortOrder: 1 }));
        expect((await source.listAccounts()).map((a) => a.id)).toEqual(["a", "b"]);
      });

      it("同 id 再存一次是更新，不會多一筆", async () => {
        await source.saveAccount(account({ id: "a", name: "現金" }));
        await source.saveAccount(account({ id: "a", name: "錢包" }));
        const list = await source.listAccounts();
        expect(list).toHaveLength(1);
        expect(list[0].name).toBe("錢包");
      });

      it("可選欄位原樣保存", async () => {
        const card = account({
          id: "card",
          type: "credit",
          statementDay: 5,
          dueDay: 20,
          group: "日常",
        });
        await source.saveAccount(card);
        expect(await source.listAccounts()).toEqual([card]);
      });

      it("初始餘額不是整數時拒絕", async () => {
        await expect(source.saveAccount(account({ initialBalance: 10.5 }))).rejects.toThrow(
          LedgerIntegrityError,
        );
        expect(await source.listAccounts()).toEqual([]);
      });

      it("改到回傳物件不影響已存資料", async () => {
        await source.saveAccount(account({ id: "a", name: "現金" }));
        (await source.listAccounts())[0].name = "被改掉";
        expect((await source.listAccounts())[0].name).toBe("現金");
      });
    });

    describe("分類", () => {
      it("存入後可讀回，依 sortOrder 排序，子分類保留 parentId", async () => {
        await source.saveCategory(category({ id: "lunch", parentId: "food", sortOrder: 2 }));
        await source.saveCategory(category({ id: "food", sortOrder: 1 }));
        const list = await source.listCategories();
        expect(list.map((c) => c.id)).toEqual(["food", "lunch"]);
        expect(list[1].parentId).toBe("food");
      });

      it("同 id 再存一次是更新", async () => {
        await source.saveCategory(category({ id: "food", archived: false }));
        await source.saveCategory(category({ id: "food", archived: true }));
        expect(await source.listCategories()).toEqual([category({ id: "food", archived: true })]);
      });

      it("可選欄位 icon 原樣保存", async () => {
        const c = category({ id: "food", icon: "utensils" });
        await source.saveCategory(c);
        expect(await source.listCategories()).toEqual([c]);
      });

      it("計算分類的交易筆數，只算 categoryId 相符的", async () => {
        await source.saveTransaction(tx({ id: "t1", categoryId: "food" }));
        await source.saveTransaction(tx({ id: "t2", categoryId: "food" }));
        await source.saveTransaction(tx({ id: "t3", categoryId: "lunch" }));
        await source.saveTransaction(
          tx({ id: "t4", type: "transfer", toAccountId: "bank", categoryId: undefined }),
        );
        expect(await source.countCategoryTransactions("food")).toBe(2);
        expect(await source.countCategoryTransactions("lunch")).toBe(1);
        expect(await source.countCategoryTransactions("none")).toBe(0);
      });

      it("沒有交易的分類可以刪除；刪除不存在的 id 不報錯", async () => {
        await source.saveCategory(category({ id: "food" }));
        await source.saveCategory(category({ id: "other", sortOrder: 1 }));
        await source.deleteCategory("food");
        await source.deleteCategory("missing");
        expect((await source.listCategories()).map((c) => c.id)).toEqual(["other"]);
      });

      it("有交易的分類刪除會拒絕，分類與交易都保留", async () => {
        await source.saveCategory(category({ id: "food" }));
        await source.saveTransaction(tx({ id: "t1", categoryId: "food" }));
        await expect(source.deleteCategory("food")).rejects.toThrow(CategoryInUseError);
        await expect(source.deleteCategory("food")).rejects.toThrow(/只能封存/);
        expect((await source.listCategories()).map((c) => c.id)).toEqual(["food"]);
        expect(await source.countCategoryTransactions("food")).toBe(1);
      });

      it("有子分類的主分類刪除會拒絕；子分類刪除後才可刪主分類", async () => {
        await source.saveCategory(category({ id: "food" }));
        await source.saveCategory(category({ id: "lunch", parentId: "food", sortOrder: 1 }));
        await expect(source.deleteCategory("food")).rejects.toMatchObject({
          name: "CategoryInUseError",
          reason: "has-children",
        });
        await source.deleteCategory("lunch");
        await source.deleteCategory("food");
        expect(await source.listCategories()).toEqual([]);
      });

      it("子分類有交易時，子分類與其主分類都不能刪", async () => {
        await source.saveCategory(category({ id: "food" }));
        await source.saveCategory(category({ id: "lunch", parentId: "food", sortOrder: 1 }));
        await source.saveTransaction(tx({ id: "t1", categoryId: "lunch" }));
        await expect(source.deleteCategory("lunch")).rejects.toMatchObject({
          reason: "has-transactions",
          count: 1,
        });
        await expect(source.deleteCategory("food")).rejects.toThrow(CategoryInUseError);
        expect(await source.listCategories()).toHaveLength(2);
      });

      describe("容器規則：有子分類的主分類不能有紀錄", () => {
        it("主分類第一次有子分類時，原有交易與週期規則搬到「〇〇（其他）」，預算不動", async () => {
          await source.importAll({
            ...emptyBackup(),
            accounts: [account({ id: "cash" })],
            categories: [category({ id: "food", name: "餐飲", icon: "utensils" })],
            transactions: [
              tx({ id: "t1", categoryId: "food", updatedAt: 1 }),
              tx({ id: "t2", categoryId: "food", amount: 80, updatedAt: 1 }),
            ],
            budgets: [
              { id: "b", name: "餐費", categoryLimits: [{ categoryId: "food", limit: 5000 }] },
            ],
            recurring: [
              {
                id: "r",
                frequency: "monthly",
                interval: 1,
                nextDate: "2027-01-01",
                template: { type: "expense", amount: 100, accountId: "cash", categoryId: "food" },
              },
            ],
          });

          await source.saveCategory(category({ id: "lunch", name: "午餐", parentId: "food" }));

          const other = (await source.listCategories()).find((c) => c.id === "food-other");
          expect(other).toEqual({
            id: "food-other",
            name: "餐飲（其他）",
            kind: "expense",
            archived: false,
            parentId: "food",
            sortOrder: 1,
            icon: "utensils",
          });
          expect(await source.countCategoryTransactions("food")).toBe(0);
          const moved = await source.listTransactions();
          expect(moved.map((t) => t.categoryId)).toEqual(["food-other", "food-other"]);
          expect(moved.every((t) => t.updatedAt > 1)).toBe(true);
          const { recurring, budgets } = await source.exportAll();
          expect(recurring[0].template.categoryId).toBe("food-other");
          expect(budgets[0].categoryLimits).toEqual([{ categoryId: "food", limit: 5000 }]);
        });

        it("主分類沒有自己的紀錄時，新增子分類不會多建「其他」", async () => {
          await source.saveCategory(category({ id: "food" }));
          await source.saveCategory(category({ id: "lunch", parentId: "food" }));
          await source.saveTransaction(tx({ id: "t1", categoryId: "lunch" }));
          await source.saveCategory(category({ id: "cafe", parentId: "food", sortOrder: 1 }));
          expect((await source.listCategories()).map((c) => c.id).sort()).toEqual([
            "cafe",
            "food",
            "lunch",
          ]);
        });

        it("匯入的子分類掛到有交易的既有主分類下，也會搬到「〇〇（其他）」", async () => {
          await source.saveCategory(category({ id: "food", name: "餐飲" }));
          await source.saveTransaction(tx({ id: "t1", categoryId: "food" }));
          await source.importRecords({
            accounts: [],
            categories: [category({ id: "lunch", name: "午餐", parentId: "food" })],
            projects: [],
            transactions: [tx({ id: "t2", categoryId: "lunch" })],
          });
          expect(await source.countCategoryTransactions("food")).toBe(0);
          expect(await source.countCategoryTransactions("food-other")).toBe(1);
          expect(await source.countCategoryTransactions("lunch")).toBe(1);
        });
      });

      describe("合併（C02）", () => {
        beforeEach(async () => {
          await source.importAll(mergeBackup());
        });

        const totals = async () => {
          const txs = await source.listTransactions();
          return { count: txs.length, sum: txs.reduce((s, t) => s + t.amount, 0) };
        };
        const byId = async (id: string) => (await source.listCategories()).find((c) => c.id === id);
        const snapshot = async () => ({ ...(await source.exportAll()), exportedAt: 0 });

        it("A 的交易全部移到 B，總筆數與總金額不變，A 封存", async () => {
          const before = await totals();
          const bBefore = await source.countCategoryTransactions("dining");
          const aBefore = await source.countCategoryTransactions("traffic");
          expect(aBefore).toBe(2);

          const result = await source.mergeCategory("traffic", "dining");

          expect(result).toEqual({ movedTransactions: 2, movedChildIds: [] });
          expect(await totals()).toEqual(before);
          expect(await source.countCategoryTransactions("traffic")).toBe(0);
          expect(await source.countCategoryTransactions("dining")).toBe(bBefore + aBefore);
          expect(await byId("traffic")).toMatchObject({ archived: true });
          expect(await byId("dining")).toMatchObject({ archived: false });
          // 金額、日期等其他欄位不動
          const moved = (await source.listTransactions()).filter((t) => t.id.startsWith("tr"));
          expect(moved.map((t) => [t.id, t.amount, t.categoryId])).toEqual([
            ["tr2", 85, "dining"],
            ["tr1", 30, "dining"],
          ]);
        });

        it("可以合併到子分類，交易掛在該子分類", async () => {
          const before = await totals();
          await source.mergeCategory("traffic", "cafe");
          expect(await totals()).toEqual(before);
          expect(await source.countCategoryTransactions("cafe")).toBe(3);
          expect(await source.countCategoryTransactions("dining")).toBe(1);
        });

        it("有子分類的主分類：子分類搬到 B 底下，子分類的交易不動；B 原有與 A 帶來的交易搬到「B（其他）」", async () => {
          const before = await totals();
          const result = await source.mergeCategory("food", "dining");
          expect(result).toEqual({
            movedTransactions: 1,
            movedChildIds: ["lunch", "cafe", "snack"],
          });
          expect(await totals()).toEqual(before);
          expect(await byId("lunch")).toMatchObject({ parentId: "dining", archived: false });
          expect(await source.countCategoryTransactions("lunch")).toBe(1);
          expect(await source.countCategoryTransactions("food")).toBe(0);
          expect(await byId("food")).toMatchObject({ archived: true });
          // dining 變成容器：自己的 d1 與 food 帶來的 f1 都改到新的子分類
          expect(await source.countCategoryTransactions("dining")).toBe(0);
          expect(await byId("dining-other")).toMatchObject({
            name: "飲食（其他）",
            parentId: "dining",
            archived: false,
          });
          expect(await source.countCategoryTransactions("dining-other")).toBe(2);
        });

        it("週期規則與預算方案引用 A 的改成 B（同時有 B 時金額相加），其他不動", async () => {
          await source.mergeCategory("traffic", "dining");
          const { budgets, recurring } = await source.exportAll();
          const limits = (id: string) => budgets.find((b) => b.id === id)?.categoryLimits;
          expect(limits("b-traffic")).toEqual([{ categoryId: "dining", limit: 2000 }]);
          expect(limits("b-both")).toEqual([
            { categoryId: "dining", limit: 6000 },
            { categoryId: "food", limit: 1000 },
          ]);
          expect(limits("b-food")).toEqual([{ categoryId: "food", limit: 8000 }]);
          expect(recurring.find((r) => r.id === "r-bus")?.template.categoryId).toBe("dining");
          expect(recurring.find((r) => r.id === "r-salary")?.template.categoryId).toBe("salary");
        });

        it.each([
          ["traffic", "traffic"],
          ["traffic", "salary"],
          ["traffic", "old"],
          ["traffic", "snack"],
          ["food", "cafe"],
          // 容器分類不能記帳：沒有子分類的分類不能合到有子分類的主分類，包括子分類合回自己的主分類
          ["traffic", "food"],
          ["lunch", "food"],
          ["traffic", "missing"],
          ["missing", "dining"],
        ])("不合法的合併 %s → %s 被拒絕，資料完全不變", async (from, to) => {
          const before = await snapshot();
          await expect(source.mergeCategory(from, to)).rejects.toThrow(CategoryRuleError);
          expect(await snapshot()).toEqual(before);
        });
      });
    });

    describe("專案（X04）", () => {
      it("新資料來源沒有專案；存入後可讀回，可選欄位原樣保存", async () => {
        expect(await source.listProjects()).toEqual([]);
        const trip = project({ id: "trip", startDate: "2026-12-01", endDate: "2026-12-05" });
        await source.saveProject(trip);
        expect(await source.listProjects()).toEqual([trip]);
      });

      it("未封存在前，同組依開始日期新的在前，沒填日期的排後面", async () => {
        await source.saveProject(project({ id: "old", startDate: "2025-01-01", archived: true }));
        await source.saveProject(project({ id: "nodate", name: "無日期" }));
        await source.saveProject(project({ id: "a", startDate: "2026-01-01" }));
        await source.saveProject(project({ id: "b", startDate: "2026-06-01" }));
        expect((await source.listProjects()).map((p) => p.id)).toEqual(["b", "a", "nodate", "old"]);
      });

      it("同 id 再存一次是更新（改名、封存）；改到回傳物件不影響已存資料", async () => {
        await source.saveProject(project({ id: "trip", name: "東京" }));
        await source.saveProject(project({ id: "trip", name: "東京五日", archived: true }));
        const list = await source.listProjects();
        expect(list).toEqual([project({ id: "trip", name: "東京五日", archived: true })]);
        list[0].name = "被改掉";
        expect((await source.listProjects())[0].name).toBe("東京五日");
      });

      it("計算專案的交易筆數，只算 projectId 相符的（轉帳也算）", async () => {
        await source.saveTransaction(tx({ id: "t1", projectId: "trip" }));
        await source.saveTransaction(
          tx({
            id: "t2",
            type: "transfer",
            toAccountId: "bank",
            categoryId: undefined,
            projectId: "trip",
          }),
        );
        await source.saveTransaction(tx({ id: "t3", projectId: "home" }));
        await source.saveTransaction(tx({ id: "t4" }));
        expect(await source.countProjectTransactions("trip")).toBe(2);
        expect(await source.countProjectTransactions("home")).toBe(1);
        expect(await source.countProjectTransactions("none")).toBe(0);
      });

      it("沒有交易的專案可以刪除；刪除不存在的 id 不報錯", async () => {
        await source.saveProject(project({ id: "trip" }));
        await source.saveProject(project({ id: "home", name: "裝修" }));
        await source.deleteProject("trip");
        await source.deleteProject("missing");
        expect((await source.listProjects()).map((p) => p.id)).toEqual(["home"]);
      });

      it("有交易的專案刪除會拒絕，專案與交易的 projectId 都保留", async () => {
        await source.saveProject(project({ id: "trip" }));
        await source.saveTransaction(tx({ id: "t1", projectId: "trip" }));
        await expect(source.deleteProject("trip")).rejects.toThrow(ProjectInUseError);
        await expect(source.deleteProject("trip")).rejects.toThrow(/只能封存/);
        expect((await source.listProjects()).map((p) => p.id)).toEqual(["trip"]);
        expect((await source.listTransactions())[0].projectId).toBe("trip");
      });

      it("查詢 projectId 只回傳該專案的交易，可跟期間、類型組合", async () => {
        await source.saveTransaction(tx({ id: "a", projectId: "trip", date: "2026-12-01" }));
        await source.saveTransaction(
          tx({
            id: "b",
            projectId: "trip",
            date: "2026-12-03",
            type: "income",
            categoryId: "salary",
          }),
        );
        await source.saveTransaction(tx({ id: "c", projectId: "home", date: "2026-12-02" }));
        await source.saveTransaction(tx({ id: "d", date: "2026-12-02" }));
        expect((await source.listTransactions({ projectId: "trip" })).map((t) => t.id)).toEqual([
          "b",
          "a",
        ]);
        expect(
          (await source.listTransactions({ projectId: "trip", to: "2026-12-02" })).map((t) => t.id),
        ).toEqual(["a"]);
        expect(
          (await source.listTransactions({ projectId: "trip", types: ["income"] })).map(
            (t) => t.id,
          ),
        ).toEqual(["b"]);
        expect(await source.listTransactions({ projectId: "none" })).toEqual([]);
      });

      it("專案匯出再還原後完整保留", async () => {
        await source.saveProject(project({ id: "trip", startDate: "2026-12-01" }));
        await source.saveTransaction(tx({ id: "t1", projectId: "trip" }));
        const backup = await source.exportAll();
        await source.importAll(emptyBackup());
        expect(await source.listProjects()).toEqual([]);
        await source.importAll(backup);
        expect(await source.listProjects()).toEqual([
          project({ id: "trip", startDate: "2026-12-01" }),
        ]);
        expect(await source.countProjectTransactions("trip")).toBe(1);
      });
    });

    describe("刪除時的引用檢查（X01、X05）", () => {
      const rule = (o: Partial<RecurringRule> = {}): RecurringRule => ({
        id: "r1",
        frequency: "monthly",
        interval: 1,
        nextDate: "2027-01-01",
        template: { type: "expense", amount: 100, accountId: "cash", categoryId: "food" },
        ...o,
      });

      it("被週期規則使用的分類不能刪；刪掉規則後可以刪", async () => {
        await source.saveCategory(category({ id: "food" }));
        await source.saveRecurringRule(rule());
        await expect(source.deleteCategory("food")).rejects.toMatchObject({
          name: "CategoryInUseError",
          reason: "has-recurring",
          count: 1,
        });
        expect(await source.listCategories()).toHaveLength(1);
        await source.deleteRecurringRule("r1");
        await source.deleteCategory("food");
        expect(await source.listCategories()).toEqual([]);
      });

      it("預算方案有填金額的分類不能刪，方案不變", async () => {
        await source.importAll({
          ...emptyBackup(),
          categories: [category({ id: "food" })],
          budgets: [
            { id: "b1", name: "餐費", categoryLimits: [{ categoryId: "food", limit: 5000 }] },
          ],
        });
        await expect(source.deleteCategory("food")).rejects.toMatchObject({
          reason: "has-budgets",
        });
        expect((await source.exportAll()).budgets[0].categoryLimits).toEqual([
          { categoryId: "food", limit: 5000 },
        ]);
      });

      it("被週期規則使用的專案不能刪", async () => {
        await source.saveProject(project({ id: "trip" }));
        await source.saveRecurringRule(
          rule({ template: { type: "expense", amount: 1, accountId: "cash", projectId: "trip" } }),
        );
        await expect(source.deleteProject("trip")).rejects.toMatchObject({
          name: "ProjectInUseError",
          reason: "has-recurring",
        });
        await source.deleteRecurringRule("r1");
        await source.deleteProject("trip");
        expect(await source.listProjects()).toHaveLength(0);
      });
    });

    describe("預算（X05）", () => {
      const budget = (o: Partial<Budget> = {}): Budget => ({
        id: "b1",
        name: "每月",
        totalLimit: 30000,
        categoryLimits: [],
        ...o,
      });

      it("新資料來源沒有預算方案；存入後可讀回，依名稱排序", async () => {
        expect(await source.listBudgets()).toEqual([]);
        const dining = budget({
          id: "c",
          name: "B 餐費",
          totalLimit: undefined,
          categoryLimits: [{ categoryId: "food", limit: 8000, rolloverSince: "2026-12" }],
          alertPercent: 90,
        });
        delete dining.totalLimit;
        await source.saveBudget(dining);
        await source.saveBudget(budget({ id: "t", name: "A 日常" }));
        const list = await source.listBudgets();
        expect(list.map((b) => b.id)).toEqual(["t", "c"]);
        expect(list[1]).toEqual(dining);
      });

      it("同 id 再存是更新；改到回傳物件不影響已存資料；可刪除，不存在的 id 不報錯", async () => {
        await source.saveBudget(budget());
        await source.saveBudget(budget({ totalLimit: 50000 }));
        const [saved] = await source.listBudgets();
        expect(saved.totalLimit).toBe(50000);
        saved.totalLimit = 1;
        expect((await source.listBudgets())[0].totalLimit).toBe(50000);
        await source.deleteBudget("b1");
        await source.deleteBudget("missing");
        expect(await source.listBudgets()).toEqual([]);
      });

      it("不合法的預算拒絕寫入", async () => {
        await expect(source.saveBudget(budget({ totalLimit: 10.5 }))).rejects.toThrow(
          LedgerIntegrityError,
        );
        await expect(source.saveBudget(budget({ totalLimit: undefined }))).rejects.toThrow(
          LedgerIntegrityError,
        );
        await expect(source.saveBudget(budget({ name: "" }))).rejects.toThrow(LedgerIntegrityError);
        expect(await source.listBudgets()).toEqual([]);
      });
    });

    describe("信用卡自動扣繳", () => {
      const run = (today: string) => source.runCardAutopay({ today, now: 7 });
      const card = (o: Partial<Account> = {}) =>
        account({
          id: "card",
          type: "credit",
          initialBalance: 0,
          statementDay: 5,
          dueDay: 20,
          autopay: { fromAccountId: "bank", since: "2026-01-01" },
          ...o,
        });

      beforeEach(async () => {
        await source.saveAccount(account({ id: "bank", type: "bank" }));
        await source.saveAccount(card());
        await source.saveTransaction(
          tx({ id: "s1", accountId: "card", amount: 1500, date: "2026-03-01", reconciled: true }),
        );
      });

      it("繳款日產生繳款並推進 lastMonth；重跑、同時跑都不重複", async () => {
        expect(await run("2026-03-20")).toEqual({ created: 1, accountIds: ["card"] });
        await Promise.all([run("2026-03-21"), run("2026-03-21")]);
        const payments = (await source.listTransactions()).filter((t) => t.type === "transfer");
        expect(payments).toEqual([
          {
            id: "autopay-card-2026-03",
            type: "transfer",
            amount: 1500,
            accountId: "bank",
            toAccountId: "card",
            date: "2026-03-20",
            note: "自動扣繳",
            createdAt: 7,
            updatedAt: 7,
          },
        ]);
        const saved = (await source.listAccounts()).find((a) => a.id === "card");
        expect(saved?.autopay).toEqual({
          fromAccountId: "bank",
          since: "2026-01-01",
          lastMonth: "2026-03",
        });
      });

      it("刪掉自動產生的繳款後不會補回來", async () => {
        await run("2026-03-20");
        await source.deleteTransaction("autopay-card-2026-03");
        expect(await run("2026-03-22")).toEqual({ created: 0, accountIds: [] });
      });

      it("還沒對帳完不繳，也不推進 lastMonth", async () => {
        await source.saveTransaction(
          tx({ id: "s2", accountId: "card", amount: 100, date: "2026-03-02" }),
        );
        expect(await run("2026-03-20")).toEqual({ created: 0, accountIds: [] });
        const saved = (await source.listAccounts()).find((a) => a.id === "card");
        expect(saved?.autopay?.lastMonth).toBeUndefined();
      });

      it("自動扣繳設定不合法時拒絕寫入帳戶", async () => {
        await expect(
          source.saveAccount(card({ autopay: { fromAccountId: "bank", since: "2026-13-01" } })),
        ).rejects.toThrow(LedgerIntegrityError);
      });
    });

    describe("週期交易（X01）", () => {
      const rent = (o: Partial<RecurringRule> = {}): RecurringRule => ({
        id: "rent",
        frequency: "monthly",
        interval: 1,
        nextDate: "2026-01-31",
        template: { type: "expense", amount: 20000, accountId: "cash", categoryId: "rent" },
        ...o,
      });
      const run = (today: string) =>
        source.runRecurringRules({ today, primaryCurrency: "TWD", now: 5 });

      beforeEach(async () => {
        await source.saveAccount(account({ id: "cash" }));
      });

      it("存入後可讀回，依下一次日期排序；可刪除，刪除不存在的 id 不報錯", async () => {
        await source.saveRecurringRule(rent({ id: "b", nextDate: "2027-02-01" }));
        await source.saveRecurringRule(
          rent({ id: "a", nextDate: "2027-01-01", endDate: "2027-12-31" }),
        );
        expect((await source.listRecurringRules()).map((r) => r.id)).toEqual(["a", "b"]);
        expect((await source.listRecurringRules())[0].endDate).toBe("2027-12-31");
        await source.deleteRecurringRule("a");
        await source.deleteRecurringRule("missing");
        expect((await source.listRecurringRules()).map((r) => r.id)).toEqual(["b"]);
      });

      it("不合法的規則拒絕寫入", async () => {
        await expect(source.saveRecurringRule(rent({ interval: 0 }))).rejects.toThrow(
          LedgerIntegrityError,
        );
        expect(await source.listRecurringRules()).toEqual([]);
      });

      it("補產生到今天，月底日期正確，nextDate 同時推進", async () => {
        await source.saveRecurringRule(rent());
        const result = await run("2026-03-31");
        expect(result).toEqual({ created: 3, ruleIds: ["rent"] });
        const txs = await source.listTransactions();
        expect(txs.map((t) => t.date)).toEqual(["2026-03-31", "2026-02-28", "2026-01-31"]);
        expect(txs.every((t) => t.amount === 20000 && t.categoryId === "rent")).toBe(true);
        expect((await source.listRecurringRules())[0]).toMatchObject({
          anchorDate: "2026-01-31",
          nextDate: "2026-04-30",
        });
      });

      it("同一天跑兩次、同時跑兩次都不重複", async () => {
        await source.saveRecurringRule(rent());
        await run("2026-02-28");
        expect(await run("2026-02-28")).toEqual({ created: 0, ruleIds: [] });
        await Promise.all([run("2026-04-30"), run("2026-04-30")]);
        expect((await source.listTransactions()).map((t) => t.date)).toEqual([
          "2026-04-30",
          "2026-03-31",
          "2026-02-28",
          "2026-01-31",
        ]);
      });

      it("nextDate 被還原成舊值（例如上次寫到一半）時，已存在的期數略過、不覆蓋使用者改過的交易", async () => {
        await source.saveRecurringRule(rent());
        await run("2026-02-28");
        const [feb] = await source.listTransactions();
        await source.saveTransaction({ ...feb, amount: 19000 });
        // 模擬 nextDate 沒推進：規則回到最初狀態
        await source.saveRecurringRule(rent());
        const result = await run("2026-03-31");
        expect(result.created).toBe(1);
        const txs = await source.listTransactions();
        expect(txs.map((t) => [t.date, t.amount])).toEqual([
          ["2026-03-31", 20000],
          ["2026-02-28", 19000],
          ["2026-01-31", 20000],
        ]);
      });

      it("刪掉某一期的交易後不會再補回來", async () => {
        await source.saveRecurringRule(rent());
        await run("2026-02-28");
        const [feb] = await source.listTransactions();
        await source.deleteTransaction(feb.id);
        await run("2026-02-28");
        expect((await source.listTransactions()).map((t) => t.date)).toEqual(["2026-01-31"]);
      });

      it("外幣範本用範本匯率算 baseAmount", async () => {
        await source.saveAccount(account({ id: "usd", currency: "USD", sortOrder: 1 }));
        await source.saveRecurringRule(
          rent({
            id: "sub",
            nextDate: "2026-12-05",
            template: { type: "expense", amount: 1099, accountId: "usd", rate: "31.5" },
          }),
        );
        await run("2026-12-05");
        expect((await source.listTransactions())[0]).toMatchObject({
          accountId: "usd",
          rate: "31.5",
          baseAmount: 346,
        });
      });

      it("還沒到期的規則不產生；規則匯出再還原後保留", async () => {
        await source.saveRecurringRule(rent({ nextDate: "2027-01-31" }));
        expect(await run("2026-12-31")).toEqual({ created: 0, ruleIds: [] });
        const backup = await source.exportAll();
        await source.importAll(emptyBackup());
        await source.importAll(backup);
        expect(await source.listRecurringRules()).toEqual(backup.recurring);
      });
    });

    describe("交易", () => {
      it("存入後可讀回完整欄位", async () => {
        const t = tx({ id: "t1", note: "午餐", categoryId: "food", projectId: "trip" });
        await source.saveTransaction(t);
        expect(await source.listTransactions()).toEqual([t]);
      });

      it("新的在前：日期遞減，同日依建立時間遞減", async () => {
        await source.saveTransaction(tx({ id: "old", date: "2026-11-30", createdAt: 3 }));
        await source.saveTransaction(tx({ id: "a", date: "2026-12-01", createdAt: 1 }));
        await source.saveTransaction(tx({ id: "b", date: "2026-12-01", createdAt: 2 }));
        expect((await source.listTransactions()).map((t) => t.id)).toEqual(["b", "a", "old"]);
      });

      it("T05：time 原樣保存；同日有時間的依時間遞減，沒時間的（舊資料）排在後面", async () => {
        await source.saveTransaction(tx({ id: "old", createdAt: 9 }));
        await source.saveTransaction(tx({ id: "lunch", time: "12:15", createdAt: 1 }));
        await source.saveTransaction(tx({ id: "dinner", time: "19:40", createdAt: 2 }));
        const list = await source.listTransactions();
        expect(list.map((t) => t.id)).toEqual(["dinner", "lunch", "old"]);
        expect(list[0].time).toBe("19:40");
        expect(list[2]).not.toHaveProperty("time");
      });

      it("T05：time 不是 HH:mm 時拒絕，且不寫入", async () => {
        for (const time of ["9:30", "25:00", "12:00:00", ""]) {
          await expect(source.saveTransaction(tx({ id: `bad-${time}`, time }))).rejects.toThrow(
            LedgerIntegrityError,
          );
        }
        expect(await source.listTransactions()).toEqual([]);
      });

      describe("一次寫入多筆（T03 saveTransactions）", () => {
        const transfer = () =>
          tx({
            id: "x1",
            type: "transfer",
            toAccountId: "bank",
            categoryId: undefined,
            amount: 1000,
          });
        const fee = () =>
          tx({ id: "x1-fee", amount: 15, categoryId: "fee", feeForTransferId: "x1" });

        it("轉帳與手續費一起寫入，欄位完整", async () => {
          await source.saveTransactions([transfer(), fee()]);
          const list = await source.listTransactions();
          expect(list).toHaveLength(2);
          expect(list.find((t) => t.id === "x1-fee")).toEqual(fee());
          expect(list.find((t) => t.id === "x1")).toEqual(transfer());
        });

        it("任何一筆不合法時整批拒絕，現有資料不變", async () => {
          await source.saveTransaction(tx({ id: "keep" }));
          await expect(
            source.saveTransactions([transfer(), { ...fee(), amount: 1.5 }], {
              deleteIds: ["keep"],
            }),
          ).rejects.toThrow(LedgerIntegrityError);
          expect((await source.listTransactions()).map((t) => t.id)).toEqual(["keep"]);
        });

        it("deleteIds 在同一次寫入刪除；不存在的 id 不報錯", async () => {
          await source.saveTransactions([transfer(), fee()]);
          await source.saveTransactions([{ ...transfer(), amount: 2000 }], {
            deleteIds: ["x1-fee", "missing"],
          });
          const list = await source.listTransactions();
          expect(list.map((t) => [t.id, t.amount])).toEqual([["x1", 2000]]);
        });

        it("同一個 id 同時寫入與刪除時以寫入為準；空陣列不做事", async () => {
          await source.saveTransactions([fee()], { deleteIds: ["x1-fee"] });
          expect((await source.listTransactions()).map((t) => t.id)).toEqual(["x1-fee"]);
          await source.saveTransactions([]);
          expect(await source.listTransactions()).toHaveLength(1);
        });

        describe("T12 退款跟著原支出的分類與專案", () => {
          const original = () =>
            tx({ id: "o1", amount: 1000, categoryId: "food", projectId: "trip" });
          const refund = () =>
            tx({
              id: "r1",
              type: "income",
              amount: 300,
              categoryId: "food",
              projectId: "trip",
              refundOfId: "o1",
            });

          it("原支出改分類、清掉專案時，退款同一次寫入一起改", async () => {
            await source.saveTransactions([original(), refund()]);
            await source.saveTransactions([
              { ...original(), categoryId: "fee", projectId: undefined },
            ]);
            const r = (await source.listTransactions()).find((t) => t.id === "r1")!;
            expect(r.categoryId).toBe("fee");
            expect(r).not.toHaveProperty("projectId");
            expect(r.amount).toBe(300);
          });

          it("分類與專案沒變、或呼叫端同時給了退款時，不改退款", async () => {
            await source.saveTransactions([original(), refund()]);
            await source.saveTransactions([{ ...original(), amount: 900 }]);
            expect((await source.listTransactions()).find((t) => t.id === "r1")).toEqual(refund());
            const mine = { ...refund(), categoryId: "other" };
            await source.saveTransactions([{ ...original(), categoryId: "fee" }, mine]);
            expect((await source.listTransactions()).find((t) => t.id === "r1")).toEqual(mine);
          });
        });
      });

      it("同 id 再存一次是更新", async () => {
        await source.saveTransaction(tx({ id: "t1", amount: 100 }));
        await source.saveTransaction(tx({ id: "t1", amount: 250 }));
        const list = await source.listTransactions();
        expect(list).toHaveLength(1);
        expect(list[0].amount).toBe(250);
      });

      it("刪除後不再出現；刪除不存在的 id 不報錯", async () => {
        await source.saveTransaction(tx({ id: "t1" }));
        await source.saveTransaction(tx({ id: "t2" }));
        await source.deleteTransaction("t1");
        await source.deleteTransaction("missing");
        expect((await source.listTransactions()).map((t) => t.id)).toEqual(["t2"]);
      });

      it("金額是小數、零或負數時拒絕，且不寫入", async () => {
        for (const amount of [12.5, 0, -100, Number.NaN]) {
          await expect(source.saveTransaction(tx({ amount }))).rejects.toThrow(
            LedgerIntegrityError,
          );
        }
        expect(await source.listTransactions()).toEqual([]);
      });

      describe("查詢", () => {
        beforeEach(async () => {
          await source.saveTransaction(tx({ id: "nov30", date: "2026-11-30", accountId: "cash" }));
          await source.saveTransaction(
            tx({ id: "dec01", date: "2026-12-01", accountId: "bank", note: "Lunch 便當" }),
          );
          await source.saveTransaction(
            tx({
              id: "move",
              type: "transfer",
              date: "2026-12-15",
              accountId: "bank",
              toAccountId: "cash",
              categoryId: undefined,
            }),
          );
          await source.saveTransaction(
            tx({ id: "dec31", date: "2026-12-31", accountId: "card", note: "晚餐" }),
          );
          await source.saveTransaction(tx({ id: "jan01", date: "2027-01-01", accountId: "cash" }));
        });

        const ids = async (q: Parameters<LedgerSource["listTransactions"]>[0]) =>
          (await source.listTransactions(q)).map((t) => t.id);

        it("期間含頭含尾", async () => {
          expect(await ids({ from: "2026-12-01", to: "2026-12-31" })).toEqual([
            "dec31",
            "move",
            "dec01",
          ]);
        });

        it("只給 from 或只給 to", async () => {
          expect(await ids({ from: "2026-12-31" })).toEqual(["jan01", "dec31"]);
          expect(await ids({ to: "2026-11-30" })).toEqual(["nov30"]);
        });

        it("帳戶篩選包含轉入該帳戶的轉帳", async () => {
          expect(await ids({ accountId: "cash" })).toEqual(["jan01", "move", "nov30"]);
        });

        it("關鍵字比對備註，不分大小寫，前後空白忽略", async () => {
          expect(await ids({ keyword: " lunch " })).toEqual(["dec01"]);
          expect(await ids({ keyword: "餐" })).toEqual(["dec31"]);
        });

        it("條件可組合", async () => {
          expect(await ids({ from: "2026-12-01", to: "2026-12-31", accountId: "bank" })).toEqual([
            "move",
            "dec01",
          ]);
          expect(await ids({ accountId: "cash", keyword: "便當" })).toEqual([]);
        });

        it("空查詢等同全部", async () => {
          expect(await ids({})).toHaveLength(5);
          expect(await ids({ keyword: "" })).toHaveLength(5);
        });

        describe("L02 多條件組合", () => {
          beforeEach(async () => {
            await source.saveAccount(account({ id: "cash", name: "現金" }));
            await source.saveAccount(account({ id: "bank", name: "Bank 銀行", sortOrder: 1 }));
            await source.saveAccount(account({ id: "card", name: "信用卡", sortOrder: 2 }));
            await source.saveCategory(category({ id: "food", name: "飲食" }));
            await source.saveCategory(category({ id: "lunch", name: "午餐", parentId: "food" }));
            await source.saveCategory(category({ id: "traffic", name: "交通", sortOrder: 1 }));
            await source.saveCategory(category({ id: "salary", name: "薪水", kind: "income" }));
            await source.saveTransaction(
              tx({ id: "dec20", date: "2026-12-20", accountId: "card", categoryId: "lunch" }),
            );
            await source.saveTransaction(
              tx({
                id: "jan02",
                date: "2027-01-02",
                accountId: "cash",
                categoryId: "traffic",
                note: "公車",
              }),
            );
            await source.saveTransaction(
              tx({
                id: "pay",
                type: "income",
                date: "2026-12-25",
                accountId: "bank",
                categoryId: "salary",
              }),
            );
          });

          it("帳戶多選，轉入帳戶也算", async () => {
            expect(await ids({ accountIds: ["cash", "card"] })).toEqual([
              "jan02",
              "jan01",
              "dec31",
              "dec20",
              "move",
              "nov30",
            ]);
          });

          it("選主分類含子分類；轉帳沒有分類", async () => {
            expect(await ids({ categoryIds: ["food"] })).toEqual([
              "jan01",
              "dec31",
              "dec20",
              "dec01",
              "nov30",
            ]);
            expect(await ids({ categoryIds: ["lunch", "salary"] })).toEqual(["pay", "dec20"]);
          });

          it("類型", async () => {
            expect(await ids({ types: ["income", "transfer"] })).toEqual(["pay", "move"]);
          });

          it("關鍵字也比對分類與帳戶名稱", async () => {
            expect(await ids({ keyword: "交通" })).toEqual(["jan02"]);
            expect(await ids({ keyword: "飲食", accountIds: ["card"] })).toEqual([
              "dec31",
              "dec20",
            ]);
            expect(await ids({ keyword: "BANK" })).toEqual(["pay", "move", "dec01"]);
          });

          it("跨年期間 + 帳戶 + 分類 + 關鍵字", async () => {
            const period = { from: "2026-12-20", to: "2027-01-05" };
            expect(await ids({ ...period, accountIds: ["cash", "card"] })).toEqual([
              "jan02",
              "jan01",
              "dec31",
              "dec20",
            ]);
            expect(
              await ids({ ...period, accountIds: ["cash", "card"], categoryIds: ["food"] }),
            ).toEqual(["jan01", "dec31", "dec20"]);
            expect(
              await ids({
                ...period,
                accountIds: ["cash", "card"],
                categoryIds: ["food"],
                keyword: "晚餐",
                types: ["expense"],
              }),
            ).toEqual(["dec31"]);
          });

          it("條件互斥時是空結果", async () => {
            expect(await ids({ types: ["transfer"], categoryIds: ["food"] })).toEqual([]);
            expect(await ids({ from: "2027-02-01", to: "2027-02-28" })).toEqual([]);
            expect(await ids({ accountIds: ["card"], keyword: "公車" })).toEqual([]);
          });
        });
      });
    });

    describe("標籤（T06）", () => {
      const tag = (id: string, name: string, sortOrder = 0): Tag => ({ id, name, sortOrder });

      it("存入後依 sortOrder 讀回；同 id 再存是改名；名稱空白拒絕", async () => {
        await source.saveTag(tag("b", "旅行", 1));
        await source.saveTag(tag("a", "報帳", 0));
        await source.saveTag(tag("b", "出差", 1));
        expect(await source.listTags()).toEqual([tag("a", "報帳", 0), tag("b", "出差", 1)]);
        await expect(source.saveTag(tag("c", "  "))).rejects.toThrow(LedgerIntegrityError);
        expect(await source.listTags()).toHaveLength(2);
      });

      it("交易的 tagIds 原樣保存；重複或空陣列拒絕", async () => {
        await source.saveTransaction(tx({ id: "t1", tagIds: ["b", "a"] }));
        expect((await source.listTransactions())[0].tagIds).toEqual(["b", "a"]);
        await expect(source.saveTransaction(tx({ id: "t2", tagIds: ["a", "a"] }))).rejects.toThrow(
          LedgerIntegrityError,
        );
        await expect(source.saveTransaction(tx({ id: "t3", tagIds: [] }))).rejects.toThrow(
          LedgerIntegrityError,
        );
      });

      it("依標籤查詢：貼了任一個就符合，可跟期間、類型同時用", async () => {
        await source.saveTransactions([
          tx({ id: "a", tagIds: ["trip"], date: "2026-12-01" }),
          tx({ id: "ab", tagIds: ["trip", "work"], date: "2026-12-02" }),
          tx({ id: "b", tagIds: ["work"], date: "2026-12-03", type: "income" }),
          tx({ id: "none", date: "2026-12-04" }),
          tx({ id: "old", tagIds: ["trip"], date: "2026-11-30" }),
        ]);
        const ids = async (query: TransactionQuery) =>
          (await source.listTransactions(query)).map((t) => t.id);
        expect(await ids({ tagIds: ["trip"] })).toEqual(["ab", "a", "old"]);
        expect(await ids({ tagIds: ["trip", "work"], from: "2026-12-01" })).toEqual([
          "b",
          "ab",
          "a",
        ]);
        expect(await ids({ tagIds: ["work"], types: ["expense"] })).toEqual(["ab"]);
        expect(await ids({ tagIds: [] })).toHaveLength(5);
      });

      it("刪除標籤：從交易、週期規則拿掉，交易保留；只剩它時整欄拿掉", async () => {
        await source.saveTag(tag("trip", "旅行"));
        await source.saveTag(tag("work", "公務", 1));
        await source.saveTransactions([
          tx({ id: "a", tagIds: ["trip"] }),
          tx({ id: "ab", tagIds: ["work", "trip"] }),
          tx({ id: "b", tagIds: ["work"] }),
        ]);
        await source.saveRecurringRule({
          id: "r1",
          frequency: "monthly",
          interval: 1,
          nextDate: "2027-01-01",
          template: {
            type: "expense",
            amount: 100,
            accountId: "cash",
            categoryId: "food",
            tagIds: ["trip"],
          },
        });
        await source.importAll({
          ...(await source.exportAll()),
        });

        expect(await source.deleteTag("trip")).toBe(2);
        expect(await source.listTags()).toEqual([tag("work", "公務", 1)]);
        const byId = new Map((await source.listTransactions()).map((t) => [t.id, t]));
        expect(byId.get("a")).toEqual(tx({ id: "a" }));
        expect(byId.get("ab")?.tagIds).toEqual(["work"]);
        expect(byId.get("b")?.tagIds).toEqual(["work"]);
        expect((await source.listRecurringRules())[0].template).not.toHaveProperty("tagIds");
        expect(await source.deleteTag("missing")).toBe(0);
      });

      it("匯出再還原保留標籤與交易的 tagIds", async () => {
        await source.saveTag(tag("trip", "旅行"));
        await source.saveTransaction(tx({ id: "a", tagIds: ["trip"] }));
        const backup = await source.exportAll();
        expect(backup.tags).toEqual([tag("trip", "旅行")]);
        await source.importAll(emptyBackup());
        expect(await source.listTags()).toEqual([]);
        await source.importAll(backup);
        expect(await source.listTags()).toEqual([tag("trip", "旅行")]);
        expect((await source.listTransactions())[0].tagIds).toEqual(["trip"]);
      });

      it("D04 importRecords 可帶新標籤", async () => {
        await source.importRecords({
          accounts: [],
          categories: [],
          projects: [],
          tags: [tag("trip", "旅行")],
          transactions: [tx({ id: "a", tagIds: ["trip"] })],
        });
        expect(await source.listTags()).toEqual([tag("trip", "旅行")]);
      });
    });

    describe("匯入新增（D04 importRecords）", () => {
      it("一次新增帳戶、分類、專案與交易，保留現有資料", async () => {
        await source.saveAccount(account({ id: "old" }));
        await source.importRecords({
          accounts: [account({ id: "bank", sortOrder: 1 })],
          categories: [category()],
          projects: [project()],
          transactions: [tx({ accountId: "bank", projectId: "trip", importKey: "moze:x#0" })],
        });
        expect((await source.listAccounts()).map((a) => a.id)).toEqual(["old", "bank"]);
        expect((await source.listCategories()).map((c) => c.id)).toEqual(["food"]);
        expect((await source.listProjects()).map((p) => p.id)).toEqual(["trip"]);
        expect(await source.listTransactions()).toEqual([
          tx({ accountId: "bank", projectId: "trip", importKey: "moze:x#0" }),
        ]);
      });

      it("任何一筆不合法就整批不寫", async () => {
        await expect(
          source.importRecords({
            accounts: [account({ id: "bank" })],
            categories: [category()],
            projects: [],
            transactions: [tx({ id: "ok" }), tx({ id: "bad", amount: 1.5 })],
          }),
        ).rejects.toThrow(LedgerIntegrityError);
        expect(await source.listAccounts()).toEqual([]);
        expect(await source.listCategories()).toEqual([]);
        expect(await source.listTransactions()).toEqual([]);
      });
    });

    describe("匯出與還原", () => {
      it("空資料來源匯出空備份，帶目前格式版本", async () => {
        const backup = await source.exportAll();
        expect(backup.formatVersion).toBe(LEDGER_BACKUP_FORMAT_VERSION);
        expect(typeof backup.exportedAt).toBe("number");
        expect(backup).toMatchObject({
          accounts: [],
          categories: [],
          transactions: [],
          projects: [],
          budgets: [],
          recurring: [],
        });
      });

      it("匯出包含所有資料", async () => {
        await source.saveAccount(account({ id: "cash" }));
        await source.saveCategory(category({ id: "food" }));
        await source.saveTransaction(tx({ id: "t1" }));
        const backup = await source.exportAll();
        expect(backup.accounts.map((a) => a.id)).toEqual(["cash"]);
        expect(backup.categories.map((c) => c.id)).toEqual(["food"]);
        expect(backup.transactions.map((t) => t.id)).toEqual(["t1"]);
      });

      it("還原會覆蓋現有資料，所有 table 都完整還原", async () => {
        await source.saveAccount(account({ id: "old-account" }));
        await source.saveTransaction(tx({ id: "old-tx" }));

        const backup = sampleBackup();
        await source.importAll(backup);

        const exported = await source.exportAll();
        expect({ ...exported, exportedAt: 0 }).toEqual({ ...backup, exportedAt: 0 });
      });

      it("匯出再還原到另一個資料來源，資料一致（含金額總和）", async () => {
        await source.importAll(sampleBackup());
        const target = await factory();
        await target.importAll(await source.exportAll());

        const sum = (txs: Transaction[]) => txs.reduce((s, t) => s + t.amount, 0);
        const [a, b] = [await source.listTransactions(), await target.listTransactions()];
        expect(b).toEqual(a);
        expect(sum(b)).toBe(sum(a));
        expect(await target.listAccounts()).toEqual(await source.listAccounts());
        expect(await target.listCategories()).toEqual(await source.listCategories());
      });

      it("備份內有非整數金額時整份拒絕，現有資料不變", async () => {
        await source.saveTransaction(tx({ id: "keep" }));
        const bad = sampleBackup();
        bad.transactions.push(tx({ id: "bad", amount: 0.1 }));
        await expect(source.importAll(bad)).rejects.toThrow(LedgerIntegrityError);
        expect((await source.listTransactions()).map((t) => t.id)).toEqual(["keep"]);
      });

      it("還原空備份等於清空", async () => {
        await source.saveAccount(account({ id: "cash" }));
        await source.saveTransaction(tx({ id: "t1" }));
        await source.importAll(emptyBackup());
        expect(await source.listAccounts()).toEqual([]);
        expect(await source.listTransactions()).toEqual([]);
      });

      it("v1 備份檔（fixture）可匯入目前版本，資料完整", async () => {
        await source.importAll(backupV1);
        const exported = await source.exportAll();
        expect(exported.formatVersion).toBe(LEDGER_BACKUP_FORMAT_VERSION);
        expect(exported.transactions.map((t) => t.id)).toEqual(["t3", "t2", "t1"]);
        expect(exported.transactions.reduce((s, t) => s + t.amount, 0)).toBe(53120);
        expect(exported.accounts).toHaveLength(3);
        expect(exported.categories).toHaveLength(3);
        expect(exported.projects).toHaveLength(1);
        // v4 預算改成方案，舊的單一範圍預算升級時清掉
        expect(exported.budgets).toEqual([]);
        expect(exported.recurring).toHaveLength(1);
      });

      it("T05：有 time 的交易匯出再還原後保留；v1 舊備份沒有 time 也是合法資料", async () => {
        await source.saveTransaction(tx({ id: "timed", time: "07:30" }));
        await source.saveTransaction(tx({ id: "untimed" }));
        const backup = await source.exportAll();
        await source.importAll(backupV1);
        expect((await source.listTransactions()).every((t) => t.time === undefined)).toBe(true);
        await source.importAll(backup);
        const list = await source.listTransactions();
        expect(list.map((t) => [t.id, t.time])).toEqual([
          ["timed", "07:30"],
          ["untimed", undefined],
        ]);
      });

      it("T13：rate、baseAmount、toAmount 與帳戶 exchangeRate 匯出再還原後保留；格式錯誤拒絕", async () => {
        const usd = account({ id: "usd", currency: "USD", exchangeRate: "32" });
        const spend = tx({
          id: "fx",
          accountId: "usd",
          amount: 1050,
          rate: "31.5",
          baseAmount: 331,
        });
        const transfer = tx({
          id: "fx-transfer",
          type: "transfer",
          amount: 3150,
          toAccountId: "usd",
          toAmount: 10000,
        });
        delete transfer.categoryId;
        await source.saveAccount(usd);
        await source.saveTransactions([spend, transfer]);
        const backup = await source.exportAll();
        await source.importAll(backupV1);
        await source.importAll(backup);
        expect((await source.listAccounts()).find((a) => a.id === "usd")).toEqual(usd);
        const list = await source.listTransactions();
        expect(list.find((t) => t.id === "fx")).toEqual(spend);
        // R08：有日期的估值匯率紀錄一樣保留；日期不合或同一天重複的拒絕
        const dated = account({
          id: "usd-dated",
          currency: "USD",
          exchangeRates: [
            { date: "2026-01-31", rate: "31" },
            { date: "2026-02-28", rate: "32.5" },
          ],
        });
        await source.saveAccount(dated);
        const datedBackup = await source.exportAll();
        await source.importAll(backupV1);
        await source.importAll(datedBackup);
        expect((await source.listAccounts()).find((a) => a.id === "usd-dated")).toEqual(dated);
        await expect(
          source.saveAccount({ ...dated, exchangeRates: [{ date: "2026-13-01", rate: "31" }] }),
        ).rejects.toThrow(LedgerIntegrityError);
        expect(list.find((t) => t.id === "fx-transfer")).toEqual(transfer);
        await expect(source.saveTransaction(tx({ id: "bad", baseAmount: 1.5 }))).rejects.toThrow(
          LedgerIntegrityError,
        );
      });

      it("比目前新的備份、缺少版本號的備份都拒絕，現有資料不變", async () => {
        await source.saveTransaction(tx({ id: "keep" }));
        const future = { ...sampleBackup(), formatVersion: LEDGER_BACKUP_FORMAT_VERSION + 1 };
        await expect(source.importAll(future)).rejects.toThrow(BackupFormatError);
        const noVersion: Partial<LedgerBackup> = sampleBackup();
        delete noVersion.formatVersion;
        await expect(source.importAll(noVersion)).rejects.toThrow(BackupFormatError);
        await expect(source.importAll("not a backup")).rejects.toThrow(BackupFormatError);
        expect((await source.listTransactions()).map((t) => t.id)).toEqual(["keep"]);
      });
    });
  });
}

// ---- 測試資料 ----

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: "cash",
    name: "現金",
    type: "cash",
    currency: "TWD",
    initialBalance: 1000,
    archived: false,
    sortOrder: 0,
    ...overrides,
  };
}

function category(overrides: Partial<Category> = {}): Category {
  return { id: "food", name: "飲食", kind: "expense", archived: false, sortOrder: 0, ...overrides };
}

function project(overrides: Partial<Project> = {}): Project {
  return { id: "trip", name: overrides.id ?? "trip", archived: false, ...overrides };
}

function tx(overrides: Partial<Transaction> = {}): Transaction {
  const base: Transaction = {
    id: "t",
    type: "expense",
    amount: 120,
    accountId: "cash",
    categoryId: "food",
    date: "2026-12-12",
    createdAt: 1,
    updatedAt: 1,
  };
  const merged = { ...base, ...overrides };
  // 允許用 undefined 表示「沒有這個欄位」，存取後才會跟 IndexedDB 讀回的物件相等
  for (const key of Object.keys(merged) as (keyof Transaction)[]) {
    if (merged[key] === undefined) delete merged[key];
  }
  return merged;
}

/**
 * 合併測試用：支出主分類 food（子分類 lunch、cafe、已封存的 snack）、沒有子分類的 dining、traffic、已封存的 old。
 * food 自己還有一筆 f1：模擬容器規則之前留下、記在有子分類主分類上的舊交易。
 */
function mergeBackup(): LedgerBackup {
  return {
    ...emptyBackup(),
    accounts: [account({ id: "cash" })],
    categories: [
      category({ id: "food", sortOrder: 0 }),
      category({ id: "lunch", parentId: "food", sortOrder: 0 }),
      category({ id: "cafe", parentId: "food", sortOrder: 1 }),
      category({ id: "snack", parentId: "food", sortOrder: 2, archived: true }),
      category({ id: "dining", sortOrder: 1 }),
      category({ id: "traffic", sortOrder: 2 }),
      category({ id: "old", sortOrder: 3, archived: true }),
      category({ id: "salary", kind: "income", sortOrder: 0 }),
    ],
    transactions: [
      tx({ id: "f1", categoryId: "food", amount: 120, date: "2026-12-01" }),
      tx({ id: "l1", categoryId: "lunch", amount: 95, date: "2026-12-02" }),
      tx({ id: "d1", categoryId: "dining", amount: 680, date: "2026-12-03" }),
      tx({ id: "c1", categoryId: "cafe", amount: 150, date: "2026-12-04" }),
      tx({ id: "tr1", categoryId: "traffic", amount: 30, date: "2026-12-05" }),
      tx({ id: "tr2", categoryId: "traffic", amount: 85, date: "2026-12-06" }),
      tx({ id: "s1", type: "income", categoryId: "salary", amount: 50000, date: "2026-12-07" }),
      tx({
        id: "x1",
        type: "transfer",
        toAccountId: "bank",
        categoryId: undefined,
        amount: 1000,
        date: "2026-12-08",
      }),
    ],
    budgets: [
      {
        id: "b-traffic",
        name: "交通",
        categoryLimits: [{ categoryId: "traffic", limit: 2000 }],
      },
      {
        id: "b-both",
        name: "外食與交通",
        totalLimit: 9000,
        categoryLimits: [
          { categoryId: "dining", limit: 3000 },
          { categoryId: "traffic", limit: 3000 },
          { categoryId: "food", limit: 1000 },
        ],
      },
      { id: "b-food", name: "餐費", categoryLimits: [{ categoryId: "food", limit: 8000 }] },
    ],
    recurring: [
      {
        id: "r-bus",
        frequency: "monthly",
        interval: 1,
        nextDate: "2027-01-01",
        template: { type: "expense", amount: 1280, accountId: "cash", categoryId: "traffic" },
      },
      {
        id: "r-salary",
        frequency: "monthly",
        interval: 1,
        nextDate: "2027-01-05",
        template: { type: "income", amount: 50000, accountId: "cash", categoryId: "salary" },
      },
    ],
  };
}

function emptyBackup(): LedgerBackup {
  return {
    formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
    exportedAt: 0,
    accounts: [],
    categories: [],
    transactions: [],
    projects: [],
    budgets: [],
    recurring: [],
    tags: [],
  };
}

function sampleBackup(): LedgerBackup {
  return {
    ...emptyBackup(),
    exportedAt: 1765500000000,
    accounts: [
      account({ id: "cash", sortOrder: 0 }),
      account({
        id: "usd",
        name: "美元帳戶",
        type: "bank",
        currency: "USD",
        initialBalance: 12345,
        sortOrder: 1,
      }),
      account({
        id: "card",
        type: "credit",
        initialBalance: -5000,
        statementDay: 5,
        dueDay: 20,
        sortOrder: 2,
      }),
    ],
    categories: [
      category({ id: "food", sortOrder: 0 }),
      category({ id: "lunch", name: "午餐", parentId: "food", icon: "utensils", sortOrder: 1 }),
      category({ id: "salary", name: "薪水", kind: "income", sortOrder: 2 }),
    ],
    transactions: [
      tx({
        id: "t3",
        date: "2026-12-10",
        type: "transfer",
        accountId: "cash",
        toAccountId: "card",
        categoryId: undefined,
        amount: 3000,
        createdAt: 3,
      }),
      tx({
        id: "t2",
        date: "2026-12-05",
        type: "income",
        categoryId: "salary",
        amount: 50000,
        createdAt: 2,
      }),
      tx({
        id: "t1",
        date: "2026-12-01",
        categoryId: "lunch",
        amount: 120,
        note: "便當",
        projectId: "trip",
        tagIds: ["tag-trip"],
        createdAt: 1,
      }),
    ],
    tags: [{ id: "tag-trip", name: "旅行", sortOrder: 0 }],
    projects: [
      {
        id: "trip",
        name: "東京旅行",
        startDate: "2026-12-01",
        endDate: "2026-12-07",
        archived: false,
      },
    ],
    budgets: [{ id: "b1", name: "餐費", categoryLimits: [{ categoryId: "food", limit: 8000 }] }],
    recurring: [
      {
        id: "r1",
        frequency: "monthly",
        interval: 1,
        nextDate: "2027-01-05",
        template: { type: "income", amount: 50000, accountId: "cash", categoryId: "salary" },
      },
    ],
  };
}
