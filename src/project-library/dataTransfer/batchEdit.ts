/**
 * 批次編輯（L05）的規則：多選交易後一次改分類、改帳戶或刪除。
 * 「要寫入哪些交易、略過哪些、為什麼」都在這裡決定，fetcher 只負責讀資料庫、
 * 把結果交給一次 LedgerSource.saveTransactions（Dexie 版是單一讀寫交易）。
 *
 * 決定：
 * - 改分類：只套用到跟目標分類同 kind 的交易（選「午餐」只改支出），收入／支出混選時其餘的略過並提示；
 *   轉帳沒有分類，一律略過。手續費支出就是一般支出，可以改分類。
 * - 改帳戶：轉帳改的是「轉出帳戶」（跟收支的 accountId 同一個欄位，也是手續費扣款的帳戶），
 *   轉入帳戶不動；手續費支出跟著轉帳的轉出帳戶一起改。改完會讓轉出與轉入相同的轉帳略過。
 *   不允許換到幣別不同的帳戶（金額是該幣別的最小單位，換幣別等於改金額），這些交易略過。
 *   單獨選到手續費（沒選它的轉帳）時略過：手續費一定扣轉帳的轉出帳戶，要改請改轉帳。
 *   X08：改到已銷帳紀錄對未結金額的影響（例如收款的對象那一邊、對象帳戶上的銷帳差額）時，
 *   跟單筆修改一樣整組解除銷帳（debts.ts 的 debtClearingAfterEdit），同一次寫入。
 * - 目標分類／帳戶不存在或已封存：整批不合法，丟 BatchEditError，什麼都不寫。
 * - 原本就是目標值的交易不寫入（不更新 updatedAt），列為「未變更」略過。
 * - 復原：三種操作都留下原樣（previous / removed），可在提示出現時復原一次（見 TransactionDeletionProvider）。
 */
import type { Account, Category, ID, Transaction } from "../interface/ledger";
import { isCategoryArchived, isContainerCategory } from "./categories";
import { debtClearingAfterEdit, releaseDebtClearing } from "./debts";
import { LedgerIntegrityError } from "./ledgerIntegrity";
import { planTransactionDeletion, type TransactionDeletionPlan } from "./transactionDeletion";
import { findDebtSettlement, findTransferFee } from "./transactions";

export type BatchSkipReason =
  /** 選取後在別處被刪掉了 */
  | "missing"
  /** 改分類：轉帳沒有分類 */
  | "transfer"
  /** 改分類：收支類型跟目標分類不同 */
  | "kind-mismatch"
  /** 原本就是目標分類／帳戶 */
  | "unchanged"
  /** 改帳戶：轉帳的轉入帳戶就是目標帳戶，改了轉出與轉入會相同 */
  | "same-as-to-account"
  /** 改帳戶：目標帳戶幣別不同 */
  | "currency-mismatch"
  /** 改帳戶：單獨選到手續費，手續費要跟著轉帳的轉出帳戶 */
  | "fee-follows-transfer";

export interface BatchSkip {
  id: ID;
  reason: BatchSkipReason;
}

export interface BatchEditPlan {
  /** 改好的交易（含跟著轉帳一起改的手續費），交給一次 saveTransactions */
  updated: Transaction[];
  /**
   * updated 每筆改之前的原樣（前 updated.length 筆同順序），復原時原封不動寫回；
   * X08 解除銷帳刪掉的差額原樣接在後面
   */
  previous: Transaction[];
  /** 選取的交易裡實際改到的筆數；跟著轉帳改的手續費不另計 */
  changedCount: number;
  skipped: BatchSkip[];
  /**
   * X08 解除銷帳時要刪的銷帳差額，跟 updated 同一次寫入；原樣也在 previous 裡，復原時寫回。
   * 只有改帳戶會用到。
   */
  deleteIds?: ID[];
  /** X08：有整組解除銷帳 */
  releasedDebtClearing?: boolean;
}

export interface BatchDeletionPlan {
  /** 要刪除的交易原樣（含轉帳的手續費），復原時寫回 */
  removed: Transaction[];
  deleteIds: ID[];
  /** X08：被一起解除銷帳的紀錄（新的樣子），跟刪除同一次寫入 */
  updated: Transaction[];
  /** updated 改動前的原樣，復原時跟 removed 一起寫回 */
  updatedOriginals: Transaction[];
  /** 選取的交易裡實際刪掉的筆數（不含連帶刪掉的手續費） */
  selectedCount: number;
  /** 連帶刪掉的手續費筆數 */
  feeCount: number;
  /** T12：連帶刪掉的退款筆數（刪支出時它的退款一起刪） */
  refundCount: number;
  skipped: BatchSkip[];
}

/** 整批不合法（目標分類／帳戶不存在或已封存），訊息直接給使用者看 */
export class BatchEditError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "BatchEditError";
  }
}

/** 去掉重複的 id，保留第一次出現的順序 */
function uniqueIds(ids: readonly ID[]): ID[] {
  return [...new Set(ids)];
}

/** 每種略過原因的說明，組成「略過 3 筆：轉帳沒有分類 2 筆、未變更 1 筆」 */
const SKIP_REASON_LABELS: Record<BatchSkipReason, string> = {
  missing: "已不存在",
  transfer: "轉帳沒有分類",
  "kind-mismatch": "收支類型不同",
  unchanged: "未變更",
  "same-as-to-account": "轉出與轉入會相同",
  "currency-mismatch": "幣別不同",
  "fee-follows-transfer": "手續費或銷帳差額跟著轉帳",
};

export function skipReasonLabel(reason: BatchSkipReason): string {
  return SKIP_REASON_LABELS[reason];
}

/** 「略過 3 筆：轉帳沒有分類 2 筆、未變更 1 筆」；沒有略過回空字串 */
export function describeSkips(skipped: readonly BatchSkip[]): string {
  if (skipped.length === 0) return "";
  const counts = new Map<BatchSkipReason, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  const parts = [...counts].map(([reason, n]) => `${skipReasonLabel(reason)} ${n} 筆`);
  return `略過 ${skipped.length} 筆：${parts.join("、")}`;
}

/** 批次改完的提示，例如「已改 3 筆分類，略過 1 筆：轉帳沒有分類 1 筆」 */
export function batchEditMessage(field: "分類" | "帳戶", plan: BatchEditPlan): string {
  const head = plan.changedCount > 0 ? `已改 ${plan.changedCount} 筆${field}` : `沒有改到${field}`;
  const released = plan.releasedDebtClearing ? "，並解除銷帳" : "";
  const skips = describeSkips(plan.skipped);
  return skips ? `${head}${released}，${skips}` : `${head}${released}`;
}

/** 批次刪除的提示；刻意不帶金額（同 L04 deletionMessage，隱藏金額時不露出數字） */
export function batchDeletionMessage(plan: BatchDeletionPlan): string {
  const extras = [
    plan.feeCount > 0 ? `手續費 ${plan.feeCount} 筆` : "",
    plan.refundCount > 0 ? `退款 ${plan.refundCount} 筆` : "",
  ].filter(Boolean);
  const fee = extras.length > 0 ? `（含${extras.join("、")}）` : "";
  const released = plan.removed.some((t) => t.debtClearingId) ? "，並解除銷帳" : "";
  const head = `已刪除 ${plan.selectedCount} 筆${fee}${released}`;
  const skips = describeSkips(plan.skipped);
  return skips ? `${head}，${skips}` : head;
}

/**
 * 批次改分類。transactions 要是資料庫目前的內容（復原才寫得回最新的樣子），
 * categories 是全部分類（判斷封存要看主分類）。
 */
export function planBatchCategoryChange(
  selectedIds: readonly ID[],
  transactions: readonly Transaction[],
  categories: readonly Category[],
  categoryId: ID,
  now: number = Date.now(),
): BatchEditPlan {
  const category = categories.find((c) => c.id === categoryId);
  if (!category) throw new BatchEditError("找不到這個分類，請重新選擇");
  if (isCategoryArchived(category, categories)) {
    throw new BatchEditError(`分類「${category.name}」已封存，請改選其他分類`);
  }
  if (isContainerCategory(category.id, categories)) {
    throw new BatchEditError(`「${category.name}」底下有子分類，請選擇子分類`);
  }

  const byId = new Map(transactions.map((t) => [t.id, t]));
  const plan: BatchEditPlan = { updated: [], previous: [], changedCount: 0, skipped: [] };
  for (const id of uniqueIds(selectedIds)) {
    const tx = byId.get(id);
    if (!tx) {
      plan.skipped.push({ id, reason: "missing" });
      continue;
    }
    let reason: BatchSkipReason | undefined;
    if (tx.type === "transfer") reason = "transfer";
    else if (tx.type !== category.kind) reason = "kind-mismatch";
    else if (tx.categoryId === category.id) reason = "unchanged";
    if (reason) {
      plan.skipped.push({ id, reason });
      continue;
    }
    plan.previous.push(tx);
    plan.updated.push({ ...tx, categoryId: category.id, updatedAt: now });
    plan.changedCount += 1;
  }
  return plan;
}

/**
 * 批次改帳戶（轉帳改轉出帳戶，手續費跟著走；規則見檔案開頭）。
 * transactions 要含轉帳的手續費（手續費不一定被選到，也不一定在畫面上），
 * 所以 fetcher 會傳資料庫的全部交易。
 */
export function planBatchAccountChange(
  selectedIds: readonly ID[],
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  accountId: ID,
  now: number = Date.now(),
): BatchEditPlan {
  const target = accounts.find((a) => a.id === accountId);
  if (!target) throw new BatchEditError("找不到這個帳戶，請重新選擇");
  if (target.archived) throw new BatchEditError(`帳戶「${target.name}」已封存，請改選其他帳戶`);

  const ids = uniqueIds(selectedIds);
  const selected = new Set(ids);
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  // 幣別只在知道原帳戶時比較；原帳戶資料不見了（理論上不會，帳戶只能封存）就不擋，讓使用者能把交易搬回來
  const currencyDiffers = (id: ID | undefined) => {
    const account = id ? accountById.get(id) : undefined;
    return !!account && account.currency !== target.currency;
  };

  const plan: BatchEditPlan = { updated: [], previous: [], changedCount: 0, skipped: [] };
  const change = (tx: Transaction) => {
    plan.previous.push(tx);
    plan.updated.push({ ...tx, accountId: target.id, updatedAt: now });
  };

  for (const id of ids) {
    const tx = byId.get(id);
    if (!tx) {
      plan.skipped.push({ id, reason: "missing" });
      continue;
    }
    const parentId = tx.feeForTransferId ?? tx.settlementForTransferId;
    const parentTransfer = parentId ? byId.get(parentId) : undefined;
    if (parentTransfer?.type === "transfer") {
      // 轉帳也有選：手續費在處理轉帳時一起改（或一起略過），不重複計算
      if (selected.has(parentTransfer.id)) continue;
      plan.skipped.push({ id, reason: "fee-follows-transfer" });
      continue;
    }

    let reason: BatchSkipReason | undefined;
    if (tx.accountId === target.id) reason = "unchanged";
    else if (currencyDiffers(tx.accountId)) reason = "currency-mismatch";
    else if (tx.type === "transfer" && tx.toAccountId === target.id) reason = "same-as-to-account";
    else if (tx.type === "transfer" && currencyDiffers(tx.toAccountId)) {
      reason = "currency-mismatch";
    }
    if (reason) {
      plan.skipped.push({ id, reason });
      continue;
    }

    change(tx);
    plan.changedCount += 1;
    if (tx.type === "transfer") {
      const fee = findTransferFee(tx.id, transactions);
      if (fee && fee.accountId !== target.id) change(fee);
      // X07：銷帳差額記在借還款的一般帳戶；改的是那一邊（還款的轉出帳戶）才跟著走
      const settlement = findDebtSettlement(tx.id, transactions);
      if (settlement && settlement.accountId === tx.accountId) change(settlement);
    }
  }
  releaseBrokenDebtClearings(plan, transactions, accounts, now);
  return plan;
}

/**
 * X08：改帳戶後對未結金額的影響變了的已銷帳紀錄，整組解除銷帳。
 * 同組其他筆拿掉標記（已在 updated 的就改 updated 那份，沒有的加進 updated、原樣加進 previous），
 * 銷帳差額刪掉（已在 updated 的從 updated 拿掉，原樣留在 previous 供復原）。
 */
function releaseBrokenDebtClearings(
  plan: BatchEditPlan,
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  now: number,
): void {
  const broken = new Set<ID>();
  plan.updated.forEach((after, i) => {
    const before = plan.previous[i];
    if (
      before.debtClearingId &&
      debtClearingAfterEdit(before, after, transactions, accounts, now)
    ) {
      broken.add(before.debtClearingId);
    }
  });
  if (broken.size === 0) return;

  const updatedIndex = new Map(plan.updated.map((t, i) => [t.id, i]));
  const deleteIds = new Set<ID>();
  for (const clearingId of broken) {
    const released = releaseDebtClearing(clearingId, transactions, { now });
    for (const id of released.deleteIds) deleteIds.add(id);
    for (const next of released.updated) {
      const i = updatedIndex.get(next.id);
      if (i === undefined) {
        plan.previous.push(transactions.find((t) => t.id === next.id)!);
        plan.updated.push(next);
        updatedIndex.set(next.id, plan.updated.length - 1);
      } else {
        const stripped = { ...plan.updated[i] };
        delete stripped.debtClearingId;
        plan.updated[i] = stripped;
      }
    }
  }
  // 要刪的差額：從 updated 拿掉；previous 保留原樣（沒在 previous 的補上），復原時寫回
  const kept: Transaction[] = [];
  const keptPrevious: Transaction[] = [];
  const removedPrevious: Transaction[] = [];
  plan.updated.forEach((t, i) => {
    if (deleteIds.has(t.id)) {
      removedPrevious.push(plan.previous[i]);
    } else {
      kept.push(t);
      keptPrevious.push(plan.previous[i]);
    }
  });
  for (const id of deleteIds) {
    if (!removedPrevious.some((t) => t.id === id)) {
      removedPrevious.push(transactions.find((t) => t.id === id)!);
    }
  }
  plan.updated = kept;
  plan.previous = [...keptPrevious, ...removedPrevious];
  plan.deleteIds = [...deleteIds];
  plan.releasedDebtClearing = true;
}

/**
 * 批次刪除：每筆用 L04 的 planTransactionDeletion（轉帳連同手續費），合併後去重。
 * 轉帳與它的手續費都被選到時，手續費算在「選取的筆數」裡，不算連帶刪除。
 */
export function planBatchDeletion(
  selectedIds: readonly ID[],
  transactions: readonly Transaction[],
): BatchDeletionPlan {
  const ids = uniqueIds(selectedIds);
  const selected = new Set(ids);
  const removedById = new Map<ID, Transaction>();
  const plan: BatchDeletionPlan = {
    removed: [],
    deleteIds: [],
    updated: [],
    updatedOriginals: [],
    selectedCount: 0,
    feeCount: 0,
    refundCount: 0,
    skipped: [],
  };
  const singles: TransactionDeletionPlan[] = [];
  for (const id of ids) {
    const single = planTransactionDeletion(id, transactions);
    if (!single) {
      plan.skipped.push({ id, reason: "missing" });
      continue;
    }
    singles.push(single);
    plan.selectedCount += 1;
    for (const t of single.removed) {
      if (removedById.has(t.id)) continue;
      removedById.set(t.id, t);
      if (selected.has(t.id)) continue;
      if (t.refundOfId) plan.refundCount += 1;
      // X08 銷帳差額跟著解除銷帳一起刪，不算手續費
      else if (!t.debtClearingId) plan.feeCount += 1;
    }
  }
  plan.removed = [...removedById.values()];
  plan.deleteIds = [...removedById.keys()];
  // X08：解除銷帳的紀錄若本身也被刪就不必改；同一筆只改一次
  const updatedById = new Map<ID, Transaction>();
  const originalsById = new Map<ID, Transaction>();
  for (const single of singles) {
    single.updated.forEach((t) => !removedById.has(t.id) && updatedById.set(t.id, t));
    single.updatedOriginals.forEach((t) => !removedById.has(t.id) && originalsById.set(t.id, t));
  }
  plan.updated = [...updatedById.values()];
  plan.updatedOriginals = [...originalsById.values()];
  return plan;
}
