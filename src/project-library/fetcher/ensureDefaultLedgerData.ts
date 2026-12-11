import {
  buildDefaultAccounts,
  buildDefaultCategories,
  shouldCreateDefaultData,
} from "../dataTransfer/defaultLedgerData";
import type { CurrencyCode } from "../interface/ledger";
import type { LedgerSource } from "./LedgerSource";

/**
 * 同一個 source 正在跑的建立流程。StrictMode 會讓 effect 連跑兩次，
 * 共用同一個 Promise 就不會重複查詢、重複寫入。
 * 跨分頁無法共用 Promise，靠固定 id 保證兩邊寫的是同一批資料。
 */
const inFlight = new WeakMap<LedgerSource, Promise<boolean>>();

/**
 * 資料庫是空的就寫入預設分類與「現金」帳戶，回傳是否有建立。
 * 只用 LedgerSource 既有的 save 方法，不碰 schema。
 */
export function ensureDefaultLedgerData(
  source: LedgerSource,
  currency: CurrencyCode,
): Promise<boolean> {
  const running = inFlight.get(source);
  if (running) return running;

  const task = createIfEmpty(source, currency).finally(() => inFlight.delete(source));
  inFlight.set(source, task);
  return task;
}

async function createIfEmpty(source: LedgerSource, currency: CurrencyCode): Promise<boolean> {
  const [accounts, categories] = await Promise.all([
    source.listAccounts(),
    source.listCategories(),
  ]);
  if (!shouldCreateDefaultData({ accounts, categories })) return false;

  // 主分類先於子分類寫入；帳戶最後寫，看到「現金」就代表分類已完整寫入
  for (const category of buildDefaultCategories()) {
    await source.saveCategory(category);
  }
  for (const account of buildDefaultAccounts(currency)) {
    await source.saveAccount(account);
  }
  return true;
}
