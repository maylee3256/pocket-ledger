import {
  assertValidAccount,
  assertValidBackup,
  assertValidTag,
  assertValidTemplate,
  assertValidTransaction,
} from "../dataTransfer/ledgerIntegrity";
import { sortTemplates } from "../dataTransfer/transactionPrefill";
import {
  removeTagFromRecurring,
  removeTagFromTemplate,
  removeTagId,
  sortTags,
} from "../dataTransfer/tags";
import { migrateBackup } from "../dataTransfer/backupMigration";
import { compareBudgets, validateBudget } from "../dataTransfer/budgets";
import { refundSourcesToSync, syncRefunds } from "../dataTransfer/refunds";
import { assertCanDeleteCategory, countCategoryReferences } from "../dataTransfer/categories";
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
  TransactionTemplate,
} from "../interface/ledger";
import type { LedgerSource, TransactionQuery } from "./LedgerSource";
import { LEDGER_BACKUP_FORMAT_VERSION } from "./ledgerSchema";

/**
 * 記憶體版 LedgerSource，給單元測試與 store 測試用。
 * 讀寫都用 structuredClone，模擬 IndexedDB 存的是複本：
 * 呼叫端改到回傳物件不會影響已存的資料，行為才跟 Dexie 版一致。
 */
export function createMemorySource(initial?: LedgerBackup): LedgerSource {
  let accounts = new Map<ID, Account>();
  let categories = new Map<ID, Category>();
  let transactions = new Map<ID, Transaction>();
  let projects = new Map<ID, Project>();
  let budgets = new Map<ID, Budget>();
  let recurring = new Map<ID, RecurringRule>();
  let tags = new Map<ID, Tag>();
  let templates = new Map<ID, TransactionTemplate>();

  const toMap = <T extends { id: ID }>(items: T[]) =>
    new Map(items.map((item) => [item.id, structuredClone(item)]));
  const values = <T>(map: Map<ID, T>) => [...map.values()].map((v) => structuredClone(v));

  /** 跟 Dexie 版同一條路：升級 → 驗證 → 寫入 */
  function load(input: unknown) {
    const backup: LedgerBackup = migrateBackup(input);
    assertValidBackup(backup);
    accounts = toMap(backup.accounts);
    categories = toMap(backup.categories);
    transactions = toMap(backup.transactions);
    projects = toMap(backup.projects);
    budgets = toMap(backup.budgets);
    recurring = toMap(backup.recurring);
    tags = toMap(backup.tags);
    templates = toMap(backup.templates);
  }

  const source: LedgerSource = {
    async listAccounts() {
      return values(accounts).sort(compareBySortOrder);
    },
    async saveAccount(account) {
      assertValidAccount(account);
      accounts.set(account.id, structuredClone(account));
    },

    async listCategories() {
      return values(categories).sort(compareBySortOrder);
    },
    async saveCategory(category) {
      categories.set(category.id, structuredClone(category));
    },
    async countCategoryTransactions(categoryId) {
      return [...transactions.values()].filter((t) => t.categoryId === categoryId).length;
    },
    async deleteCategory(id) {
      assertCanDeleteCategory(id, {
        transactionCount: await source.countCategoryTransactions(id),
        childCount: [...categories.values()].filter((c) => c.parentId === id).length,
        ...countCategoryReferences(id, {
          recurring: [...recurring.values()],
          budgets: [...budgets.values()],
        }),
      });
      categories.delete(id);
    },
    async mergeCategory(fromId, toId) {
      // 先算完全部變更再一次寫入；planCategoryMerge 不合法會在寫入前丟錯，跟 Dexie 版回滾的結果一致
      const plan = planCategoryMerge(fromId, toId, values(categories));
      const now = Date.now();
      const txs = values(transactions)
        .filter((t) => t.categoryId === fromId)
        .map((t) => ({ ...t, categoryId: toId, updatedAt: now }));
      const nextBudgets = values(budgets)
        .map((b) => remapBudgetCategory(b, fromId, toId))
        .filter((b) => b !== null);
      const nextRecurring = values(recurring)
        .map((r) => remapRecurringCategory(r, fromId, toId))
        .filter((r) => r !== null);

      txs.forEach((t) => transactions.set(t.id, t));
      plan.categories.forEach((c) => categories.set(c.id, structuredClone(c)));
      nextBudgets.forEach((b) => budgets.set(b.id, b));
      nextRecurring.forEach((r) => recurring.set(r.id, r));
      return { movedTransactions: txs.length, movedChildIds: plan.movedChildIds };
    },

    async listProjects() {
      return values(projects).sort(compareProjects);
    },
    async saveProject(project) {
      projects.set(project.id, structuredClone(project));
    },
    async countProjectTransactions(projectId) {
      return [...transactions.values()].filter((t) => t.projectId === projectId).length;
    },
    async deleteProject(id) {
      assertCanDeleteProject(
        id,
        await source.countProjectTransactions(id),
        countProjectReferences(id, {
          recurring: [...recurring.values()],
          budgets: [...budgets.values()],
        }),
      );
      projects.delete(id);
    },

    async listTags() {
      return sortTags(values(tags));
    },
    async saveTag(tag) {
      assertValidTag(tag);
      tags.set(tag.id, structuredClone(tag));
    },
    async deleteTag(id) {
      // 先算完全部變更再寫，跟 Dexie 版同一套規則
      const txs = values(transactions)
        .map((t) => removeTagId(t, id))
        .filter((t) => t !== null);
      const rules = values(recurring)
        .map((r) => removeTagFromRecurring(r, id))
        .filter((r) => r !== null);
      const nextTemplates = values(templates)
        .map((t) => removeTagFromTemplate(t, id))
        .filter((t) => t !== null);
      txs.forEach((t) => transactions.set(t.id, t));
      rules.forEach((r) => recurring.set(r.id, r));
      nextTemplates.forEach((t) => templates.set(t.id, t));
      tags.delete(id);
      return txs.length;
    },

    async listTemplates() {
      return sortTemplates(values(templates));
    },
    async saveTemplate(template) {
      assertValidTemplate(template);
      templates.set(template.id, structuredClone(template));
    },
    async deleteTemplate(id) {
      templates.delete(id);
    },

    async listTransactions(query?: TransactionQuery) {
      // 分類展開與名稱比對要用到的資料只在需要時才複製
      const context = queryNeedsContext(query)
        ? { accounts: [...accounts.values()], categories: [...categories.values()] }
        : undefined;
      return filterAndSortTransactions(values(transactions), query, context);
    },
    async saveTransaction(tx) {
      assertValidTransaction(tx);
      transactions.set(tx.id, structuredClone(tx));
    },
    async saveTransactions(txs, options = {}) {
      // 先全部驗證完才寫，任何一筆不合法都不動資料，跟 Dexie 版回滾的結果一致
      txs.forEach(assertValidTransaction);
      const saving = new Set(txs.map((t) => t.id));
      // T12：支出改了分類或專案時，它的退款一起改（同 Dexie 版）
      const changed = refundSourcesToSync(txs, transactions);
      const synced =
        changed.size > 0 ? syncRefunds(changed, values(transactions), { skipIds: saving }) : [];
      for (const id of options.deleteIds ?? []) if (!saving.has(id)) transactions.delete(id);
      for (const t of [...txs, ...synced]) transactions.set(t.id, structuredClone(t));
    },
    async deleteTransaction(id) {
      transactions.delete(id);
    },

    async listRecurringRules() {
      return values(recurring).sort(compareRecurringRules);
    },
    async saveRecurringRule(rule) {
      validateRecurringRule(rule);
      recurring.set(rule.id, structuredClone(rule));
    },
    async deleteRecurringRule(id) {
      recurring.delete(id);
    },
    async runRecurringRules({ today, primaryCurrency, now = Date.now() }) {
      // 跟 Dexie 版同一套：先算完、全部驗證過才寫入；已存在的 id 略過不覆蓋
      const due = values(recurring).filter((r) => r.nextDate <= today);
      const accountsById = new Map([...accounts.values()].map((a) => [a.id, a]));
      const plans = planRecurringRun(due, { today, now, accountsById, primaryCurrency });
      const candidates = plans.flatMap((p) => p.transactions);
      candidates.forEach(assertValidTransaction);
      const fresh = candidates.filter((t) => !transactions.has(t.id));
      fresh.forEach((t) => transactions.set(t.id, structuredClone(t)));
      plans.forEach((p) => recurring.set(p.rule.id, structuredClone(p.rule)));
      const freshIds = new Set(fresh.map((t) => t.id));
      return {
        created: fresh.length,
        ruleIds: plans
          .filter((p) => p.transactions.some((t) => freshIds.has(t.id)))
          .map((p) => p.rule.id),
      };
    },

    async listBudgets() {
      return values(budgets).sort(compareBudgets);
    },
    async saveBudget(budget) {
      validateBudget(budget);
      budgets.set(budget.id, structuredClone(budget));
    },
    async deleteBudget(id) {
      budgets.delete(id);
    },

    async importRecords(records) {
      // 先全部驗證完才寫，跟 Dexie 版回滾的結果一致
      records.accounts.forEach(assertValidAccount);
      records.transactions.forEach(assertValidTransaction);
      records.tags?.forEach(assertValidTag);
      for (const t of records.tags ?? []) tags.set(t.id, structuredClone(t));
      for (const a of records.accounts) accounts.set(a.id, structuredClone(a));
      for (const c of records.categories) categories.set(c.id, structuredClone(c));
      for (const p of records.projects) projects.set(p.id, structuredClone(p));
      for (const t of records.transactions) transactions.set(t.id, structuredClone(t));
    },

    async exportAll() {
      return {
        formatVersion: LEDGER_BACKUP_FORMAT_VERSION,
        exportedAt: Date.now(),
        accounts: values(accounts).sort(compareBySortOrder),
        categories: values(categories).sort(compareBySortOrder),
        transactions: filterAndSortTransactions(values(transactions)),
        projects: values(projects),
        budgets: values(budgets),
        recurring: values(recurring),
        tags: sortTags(values(tags)),
        templates: sortTemplates(values(templates)),
      };
    },
    async importAll(backup) {
      load(backup);
    },
  };

  if (initial) load(initial);
  return source;
}
