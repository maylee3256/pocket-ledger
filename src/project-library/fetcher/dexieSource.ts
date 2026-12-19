import Dexie, { type DexieOptions, type EntityTable } from "dexie";
import {
  assertValidAccount,
  assertValidBackup,
  assertValidTag,
  assertValidTransaction,
} from "../dataTransfer/ledgerIntegrity";
import { removeTagFromRecurring, removeTagId, sortTags } from "../dataTransfer/tags";
import { migrateBackup } from "../dataTransfer/backupMigration";
import { hasActiveAutopay, planAutopayRun } from "../dataTransfer/cardAutopay";
import { compareBudgets, validateBudget } from "../dataTransfer/budgets";
import { refundSourcesToSync, syncRefunds } from "../dataTransfer/refunds";
import {
  assertCanDeleteCategory,
  countCategoryReferences,
  isContainerCategory,
  planOtherChild,
} from "../dataTransfer/categories";
import {
  assertCanDeleteProject,
  compareProjects,
  countProjectReferences,
} from "../dataTransfer/projects";
import {
  compareRecurringRules,
  planRecurringRun,
  validateRecurringRule,
} from "../dataTransfer/recurring";
import {
  planCategoryMerge,
  remapBudgetCategory,
  remapRecurringCategory,
} from "../dataTransfer/categoryMerge";
import {
  compareBySortOrder,
  filterAndSortTransactions,
  queryNeedsContext,
} from "../dataTransfer/transactionQuery";
import type {
  Account,
  Budget,
  Category,
  ID,
  LedgerBackup,
  Project,
  RecurringRule,
  Tag,
  Transaction,
} from "../interface/ledger";
import type { LedgerSource, TransactionQuery } from "./LedgerSource";
import {
  LEDGER_BACKUP_FORMAT_VERSION,
  LEDGER_DB_NAME,
  LEDGER_DB_SCHEMAS,
  LEDGER_TABLES,
  type LedgerDbSchema,
} from "./ledgerSchema";

/** Dexie 資料庫本體；schema 定義在 ledgerSchema.ts */
export class LedgerDB extends Dexie {
  accounts!: EntityTable<Account, "id">;
  categories!: EntityTable<Category, "id">;
  transactions!: EntityTable<Transaction, "id">;
  projects!: EntityTable<Project, "id">;
  budgets!: EntityTable<Budget, "id">;
  recurring!: EntityTable<RecurringRule, "id">;
  tags!: EntityTable<Tag, "id">;

  /** schemas 只給測試模擬版本升級用；正式一律用 LEDGER_DB_SCHEMAS */
  constructor(
    name: string = LEDGER_DB_NAME,
    options?: DexieOptions,
    schemas: readonly LedgerDbSchema[] = LEDGER_DB_SCHEMAS,
  ) {
    super(name, options);
    for (const schema of schemas) {
      const version = this.version(schema.version).stores(schema.stores);
      if (schema.upgrade) version.upgrade(schema.upgrade);
    }
  }
}

export interface DexieSourceOptions {
  /** 測試用：每個測試給不同名稱，避免互相污染 */
  dbName?: string;
  /** 測試用：注入 fake-indexeddb 的 indexedDB / IDBKeyRange */
  dexieOptions?: DexieOptions;
}

/**
 * IndexedDB 版 LedgerSource。Dexie 在第一次查詢時才開啟資料庫，
 * 所以在 SSR / 靜態輸出階段 import 這支檔案不會碰到 indexedDB。
 */
export function createDexieSource(
  options: DexieSourceOptions = {},
): LedgerSource & { db: LedgerDB } {
  const db = new LedgerDB(options.dbName, options.dexieOptions);

  /**
   * 主分類有子分類之後，把它自己的交易與週期規則搬到「〇〇（其他）」子分類（容器規則見 categories.ts）。
   * 要在含 categories、transactions、recurring 的讀寫交易內呼叫。
   */
  async function moveContainerRecords(parentId: ID | undefined, now: number) {
    if (!parentId) return;
    const all = await db.categories.toArray();
    if (!isContainerCategory(parentId, all)) return;
    const ownCount = await db.transactions.where("categoryId").equals(parentId).count();
    // 規則通常只有幾筆，不建索引，整表讀出來找
    const rules = (await db.recurring.toArray()).filter((r) => r.template.categoryId === parentId);
    if (ownCount === 0 && rules.length === 0) return;
    const { child, created } = planOtherChild(
      all.find((c) => c.id === parentId)!,
      all,
    );
    if (created) await db.categories.put(child);
    await db.transactions
      .where("categoryId")
      .equals(parentId)
      .modify({ categoryId: child.id, updatedAt: now });
    await db.recurring.bulkPut(rules.map((r) => remapRecurringCategory(r, parentId, child.id)!));
  }

  return {
    db,

    async listAccounts() {
      return (await db.accounts.toArray()).sort(compareBySortOrder);
    },
    async saveAccount(account) {
      assertValidAccount(account);
      await db.accounts.put(account);
    },

    async listCategories() {
      return (await db.categories.toArray()).sort(compareBySortOrder);
    },
    async saveCategory(category) {
      // 新增子分類時，主分類原有的紀錄在同一個讀寫交易內搬到「〇〇（其他）」
      await db.transaction("rw", [db.categories, db.transactions, db.recurring], async () => {
        await db.categories.put(category);
        await moveContainerRecords(category.parentId, Date.now());
      });
    },
    async countCategoryTransactions(categoryId) {
      return db.transactions.where("categoryId").equals(categoryId).count();
    },
    async deleteCategory(id) {
      // 檢查與刪除放同一個讀寫交易，避免檢查完、刪除前剛好有交易寫入這個分類
      await db.transaction(
        "rw",
        [db.categories, db.transactions, db.recurring, db.budgets],
        async () => {
          assertCanDeleteCategory(id, {
            transactionCount: await db.transactions.where("categoryId").equals(id).count(),
            childCount: await db.categories.where("parentId").equals(id).count(),
            // 規則與預算通常只有幾筆，不建索引，整表讀出來數
            ...countCategoryReferences(id, {
              recurring: await db.recurring.toArray(),
              budgets: await db.budgets.toArray(),
            }),
          });
          await db.categories.delete(id);
        },
      );
    },
    async mergeCategory(fromId, toId) {
      // 檢查、改交易、搬子分類、改週期規則與預算、封存 A 都在同一個讀寫交易：
      // 任何一步丟錯 Dexie 會整個回滾，不會出現交易搬了一半或 A 沒封存的狀態
      return db.transaction(
        "rw",
        [db.categories, db.transactions, db.budgets, db.recurring],
        async () => {
          const plan = planCategoryMerge(fromId, toId, await db.categories.toArray());
          const now = Date.now();
          const movedTransactions = await db.transactions
            .where("categoryId")
            .equals(fromId)
            .modify({ categoryId: toId, updatedAt: now });
          await db.categories.bulkPut(plan.categories);
          const budgets = (await db.budgets.toArray())
            .map((b) => remapBudgetCategory(b, fromId, toId))
            .filter((b) => b !== null);
          await db.budgets.bulkPut(budgets);
          const recurring = (await db.recurring.toArray())
            .map((r) => remapRecurringCategory(r, fromId, toId))
            .filter((r) => r !== null);
          await db.recurring.bulkPut(recurring);
          // A 帶著子分類合到沒有子分類的 B：B 變成容器，B 原有（與 A 帶來）的紀錄搬到「B（其他）」
          await moveContainerRecords(toId, now);
          return { movedTransactions, movedChildIds: plan.movedChildIds };
        },
      );
    },

    async listProjects() {
      return (await db.projects.toArray()).sort(compareProjects);
    },
    async saveProject(project) {
      await db.projects.put(project);
    },
    async countProjectTransactions(projectId) {
      return db.transactions.where("projectId").equals(projectId).count();
    },
    async deleteProject(id) {
      // 檢查與刪除放同一個讀寫交易，避免檢查完、刪除前剛好有交易標上這個專案
      await db.transaction("rw", [db.projects, db.transactions, db.recurring], async () => {
        assertCanDeleteProject(
          id,
          await db.transactions.where("projectId").equals(id).count(),
          countProjectReferences(id, { recurring: await db.recurring.toArray() }),
        );
        await db.projects.delete(id);
      });
    },

    async listTags() {
      return sortTags(await db.tags.toArray());
    },
    async saveTag(tag) {
      assertValidTag(tag);
      await db.tags.put(tag);
    },
    async deleteTag(id) {
      // 刪標籤與拿掉引用在同一個讀寫交易：中途失敗整個回滾，不會留下指向已刪標籤的交易
      return db.transaction("rw", [db.tags, db.transactions, db.recurring], async () => {
        const txs = (await db.transactions.where("tagIds").equals(id).toArray())
          .map((t) => removeTagId(t, id))
          .filter((t) => t !== null);
        await db.transactions.bulkPut(txs);
        // 規則通常只有幾筆，不建索引，整表讀出來改
        const rules = (await db.recurring.toArray())
          .map((r) => removeTagFromRecurring(r, id))
          .filter((r) => r !== null);
        await db.recurring.bulkPut(rules);
        await db.tags.delete(id);
        return txs.length;
      });
    },

    async listTransactions(query?: TransactionQuery) {
      // 有專案就用 projectId 索引、有期間就用 date 索引先縮小範圍，其餘條件交給共用的純函式。
      // 分類條件與關鍵字要用到帳戶、分類資料（L02），在同一個唯讀交易內一起讀，資料才一致。
      return db.transaction("r", [db.transactions, db.accounts, db.categories], async () => {
        // 專案頁（X04）只要一個專案的交易，用 projectId 索引比掃全部快；其餘條件照樣交給純函式
        const rows = query?.projectId
          ? await db.transactions.where("projectId").equals(query.projectId).toArray()
          : query?.from || query?.to
            ? await db.transactions
                .where("date")
                .between(query.from ?? Dexie.minKey, query.to ?? Dexie.maxKey, true, true)
                .toArray()
            : await db.transactions.toArray();
        const context = queryNeedsContext(query)
          ? { accounts: await db.accounts.toArray(), categories: await db.categories.toArray() }
          : undefined;
        return filterAndSortTransactions(rows, query, context);
      });
    },
    async saveTransaction(tx) {
      assertValidTransaction(tx);
      await db.transactions.put(tx);
    },
    async saveTransactions(txs, options = {}) {
      txs.forEach(assertValidTransaction);
      const saving = new Set(txs.map((t) => t.id));
      const deleteIds = (options.deleteIds ?? []).filter((id) => !saving.has(id));
      // 刪除與寫入在同一個讀寫交易：任何一步失敗 Dexie 會整個回滾，不會只寫了轉帳沒寫手續費
      await db.transaction("rw", db.transactions, async () => {
        // T12：支出改了分類或專案時，它的退款一起改。refundOfId 沒有索引，只有真的改了才掃全表
        const expenses = txs.filter((t) => t.type === "expense");
        const previous =
          expenses.length > 0 ? await db.transactions.bulkGet(expenses.map((t) => t.id)) : [];
        const changed = refundSourcesToSync(
          txs,
          new Map(previous.filter((t) => t !== undefined).map((t) => [t.id, t])),
        );
        const synced =
          changed.size > 0
            ? syncRefunds(
                changed,
                await db.transactions
                  .filter((t) => !!t.refundOfId && changed.has(t.refundOfId))
                  .toArray(),
                { skipIds: saving },
              )
            : [];
        await db.transactions.bulkDelete(deleteIds);
        await db.transactions.bulkPut([...txs, ...synced]);
      });
    },
    async deleteTransaction(id) {
      await db.transactions.delete(id);
    },

    async listRecurringRules() {
      return (await db.recurring.toArray()).sort(compareRecurringRules);
    },
    async saveRecurringRule(rule) {
      validateRecurringRule(rule);
      await db.recurring.put(rule);
    },
    async deleteRecurringRule(id) {
      await db.recurring.delete(id);
    },
    async runRecurringRules({ today, primaryCurrency, now = Date.now() }) {
      // 讀到期規則、檢查已有的交易、寫交易、推進 nextDate 全在同一個讀寫交易：
      // 中途失敗整個回滾；兩個分頁同時跑時 IndexedDB 會讓讀寫交易排隊，後跑的讀到推進後的 nextDate
      return db.transaction("rw", [db.recurring, db.transactions, db.accounts], async () => {
        const due = await db.recurring.where("nextDate").belowOrEqual(today).toArray();
        if (due.length === 0) return { created: 0, ruleIds: [] };
        const accountsById = new Map((await db.accounts.toArray()).map((a) => [a.id, a]));
        const plans = planRecurringRun(due, { today, now, accountsById, primaryCurrency });
        const candidates = plans.flatMap((p) => p.transactions);
        candidates.forEach(assertValidTransaction);
        // 同一期的 id 固定：已存在（之前產生過、可能被使用者改過）就略過，不覆蓋
        const existing = await db.transactions.bulkGet(candidates.map((t) => t.id));
        const fresh = candidates.filter((_, i) => existing[i] === undefined);
        await db.transactions.bulkAdd(fresh);
        await db.recurring.bulkPut(plans.map((p) => p.rule));
        const freshIds = new Set(fresh.map((t) => t.id));
        return {
          created: fresh.length,
          ruleIds: plans
            .filter((p) => p.transactions.some((t) => freshIds.has(t.id)))
            .map((p) => p.rule.id),
        };
      });
    },

    async runCardAutopay({ today, now = Date.now() }) {
      // 讀帳戶與交易、寫繳款、推進 lastMonth 全在同一個讀寫交易，作法同 runRecurringRules
      return db.transaction("rw", [db.accounts, db.transactions], async () => {
        const accounts = await db.accounts.toArray();
        const cardIds = accounts.filter(hasActiveAutopay).map((a) => a.id);
        if (cardIds.length === 0) return { created: 0, accountIds: [] };
        const related = await db.transactions
          .where("accountId")
          .anyOf(cardIds)
          .or("toAccountId")
          .anyOf(cardIds)
          .toArray();
        const plan = planAutopayRun(accounts, related, today, now);
        plan.transactions.forEach(assertValidTransaction);
        const existing = await db.transactions.bulkGet(plan.transactions.map((t) => t.id));
        const fresh = plan.transactions.filter((_, i) => existing[i] === undefined);
        await db.transactions.bulkAdd(fresh);
        await db.accounts.bulkPut(plan.accounts);
        return { created: fresh.length, accountIds: fresh.map((t) => t.toAccountId!) };
      });
    },

    async listBudgets() {
      return (await db.budgets.toArray()).sort(compareBudgets);
    },
    async saveBudget(budget) {
      validateBudget(budget);
      await db.budgets.put(budget);
    },
    async deleteBudget(id) {
      await db.budgets.delete(id);
    },

    async importRecords(records) {
      records.accounts.forEach(assertValidAccount);
      records.transactions.forEach(assertValidTransaction);
      records.tags?.forEach(assertValidTag);
      // 所有表在同一個讀寫交易：任何一步失敗 Dexie 會整個回滾，不會只建了帳戶沒寫交易
      await db.transaction(
        "rw",
        [db.accounts, db.categories, db.projects, db.transactions, db.tags, db.recurring],
        async () => {
          await db.accounts.bulkPut([...records.accounts]);
          await db.categories.bulkPut([...records.categories]);
          await db.projects.bulkPut([...records.projects]);
          await db.tags.bulkPut([...(records.tags ?? [])]);
          await db.transactions.bulkPut([...records.transactions]);
          // 匯入的子分類讓既有主分類第一次有子分類時，主分類原有的紀錄搬到「〇〇（其他）」
          const now = Date.now();
          for (const parentId of new Set(records.categories.map((c) => c.parentId))) {
            await moveContainerRecords(parentId, now);
          }
        },
      );
    },

    async exportAll(): Promise<LedgerBackup> {
      // 同一個唯讀交易內讀完，避免匯出到一半有寫入造成不一致
      return db.transaction("r", [...LEDGER_TABLES], async () => ({
        formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
        exportedAt: Date.now(),
        accounts: (await db.accounts.toArray()).sort(compareBySortOrder),
        categories: (await db.categories.toArray()).sort(compareBySortOrder),
        transactions: filterAndSortTransactions(await db.transactions.toArray()),
        projects: await db.projects.toArray(),
        budgets: await db.budgets.toArray(),
        recurring: await db.recurring.toArray(),
        tags: sortTags(await db.tags.toArray()),
      }));
    },
    async importAll(input) {
      // 舊版備份先升到目前格式，再整份驗證；任一步失敗都不會動到現有資料
      const backup = migrateBackup(input);
      assertValidBackup(backup);
      // 清空與寫入在同一個交易：中途失敗會整個回滾，不會只剩半份資料
      await db.transaction("rw", [...LEDGER_TABLES], async () => {
        await Promise.all(LEDGER_TABLES.map((name) => db.table(name).clear()));
        await Promise.all([
          db.accounts.bulkPut(backup.accounts),
          db.categories.bulkPut(backup.categories),
          db.transactions.bulkPut(backup.transactions),
          db.projects.bulkPut(backup.projects),
          db.budgets.bulkPut(backup.budgets),
          db.recurring.bulkPut(backup.recurring),
          db.tags.bulkPut(backup.tags),
        ]);
      });
    },
  };
}
