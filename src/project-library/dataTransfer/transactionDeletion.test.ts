import { describe, expect, it } from "vitest";
import type { Transaction } from "../interface/ledger";
import {
  createUndoSlot,
  deletionMessage,
  planTransactionDeletion,
  UNDO_WINDOW_MS,
} from "./transactionDeletion";

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: "t1",
    type: "expense",
    amount: 100,
    accountId: "cash",
    categoryId: "food",
    date: "2026-12-01",
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

const transfer = tx({
  id: "x1",
  type: "transfer",
  toAccountId: "bank",
  categoryId: undefined,
  amount: 1000,
});
const fee = tx({ id: "x1-fee", amount: 15, categoryId: "fee", feeForTransferId: "x1" });
const lunch = tx({ id: "lunch" });

describe("planTransactionDeletion", () => {
  it("一般交易只刪自己，留下資料庫裡的原樣", () => {
    const plan = planTransactionDeletion("lunch", [transfer, fee, lunch]);
    expect(plan).toEqual({
      removed: [lunch],
      deleteIds: ["lunch"],
      updated: [],
      updatedOriginals: [],
    });
  });

  it("轉帳連同手續費一起刪", () => {
    const plan = planTransactionDeletion("x1", [lunch, fee, transfer]);
    expect(plan?.deleteIds).toEqual(["x1", "x1-fee"]);
    expect(plan?.removed).toEqual([transfer, fee]);
  });

  it("沒有手續費的轉帳只刪自己", () => {
    expect(planTransactionDeletion("x1", [transfer, lunch])?.deleteIds).toEqual(["x1"]);
  });

  it("單獨刪手續費：當一般支出處理，轉帳保留", () => {
    expect(planTransactionDeletion("x1-fee", [transfer, fee])?.deleteIds).toEqual(["x1-fee"]);
  });

  it("支出的 feeForTransferId 指向自己以外：不會被誤當成某筆的手續費刪掉", () => {
    const other = tx({ id: "other", feeForTransferId: "x2" });
    expect(planTransactionDeletion("x1", [transfer, other])?.deleteIds).toEqual(["x1"]);
  });

  it("T12：刪支出連同它的退款；單獨刪退款只刪自己", () => {
    const refund = tx({ id: "r1", type: "income", amount: 30, refundOfId: "lunch" });
    const plan = planTransactionDeletion("lunch", [refund, lunch, transfer]);
    expect(plan?.removed).toEqual([lunch, refund]);
    expect(deletionMessage(plan!.removed)).toBe("已刪除支出（含退款 1 筆）");
    const single = planTransactionDeletion("r1", [refund, lunch]);
    expect(single?.deleteIds).toEqual(["r1"]);
    expect(deletionMessage(single!.removed)).toBe("已刪除退款");
  });

  it("找不到（已被刪掉）回 undefined", () => {
    expect(planTransactionDeletion("missing", [lunch])).toBeUndefined();
  });
});

describe("deletionMessage", () => {
  it("帶類型、不帶金額", () => {
    expect(deletionMessage([lunch])).toBe("已刪除支出");
    expect(deletionMessage([tx({ type: "income" })])).toBe("已刪除收入");
  });

  it("含手續費時註明", () => {
    expect(deletionMessage([transfer, fee])).toBe("已刪除轉帳（含手續費）");
  });
});

describe("createUndoSlot：只保留最後一次刪除，復原一次", () => {
  it("時限內可取回一次，第二次取不到", () => {
    const slot = createUndoSlot<string>(1000);
    const token = slot.put("a", 0);
    expect(slot.take(token, 500)).toBe("a");
    expect(slot.take(token, 600)).toBeUndefined();
  });

  it("新的刪除取代前一個：舊 token 失效，新的仍可復原", () => {
    const slot = createUndoSlot<string>(1000);
    const first = slot.put("a", 0);
    const second = slot.put("b", 10);
    expect(slot.take(first, 20)).toBeUndefined();
    expect(slot.take(second, 20)).toBe("b");
  });

  it("過期後取不到", () => {
    const slot = createUndoSlot<string>(1000);
    const token = slot.put("a", 0);
    expect(slot.take(token, 1001)).toBeUndefined();
  });

  it("clear 之後取不到", () => {
    const slot = createUndoSlot<string>(1000);
    const token = slot.put("a", 0);
    slot.clear();
    expect(slot.take(token, 1)).toBeUndefined();
  });

  it("預設時限涵蓋整個 toast 顯示期間", () => {
    const slot = createUndoSlot<string>();
    const token = slot.put("a", 0);
    expect(slot.take(token, UNDO_WINDOW_MS)).toBe("a");
  });
});

describe("X07 銷帳差額", () => {
  const collect = tx({
    id: "c1",
    type: "transfer",
    accountId: "amy",
    toAccountId: "bank",
    categoryId: undefined,
    amount: 1000,
  });
  const diff = tx({
    id: "c1-settle",
    type: "income",
    accountId: "bank",
    categoryId: "overtime",
    amount: 200,
    settlementForTransferId: "c1",
  });

  it("刪收款連同銷帳差額；單獨刪差額只刪它自己", () => {
    expect(planTransactionDeletion("c1", [collect, diff, lunch])?.deleteIds).toEqual([
      "c1",
      "c1-settle",
    ]);
    expect(planTransactionDeletion("c1-settle", [collect, diff])?.deleteIds).toEqual(["c1-settle"]);
  });

  it("提示文字標出含銷帳差額", () => {
    expect(deletionMessage([collect, diff])).toBe("已刪除轉帳（含銷帳差額）");
  });
});

describe("X08 刪除已銷帳的紀錄", () => {
  const lend = tx({
    id: "l1",
    type: "transfer",
    toAccountId: "amy",
    categoryId: undefined,
    amount: 500,
    debtClearingId: "c1",
  });
  const collect = tx({
    id: "c-in",
    type: "transfer",
    accountId: "amy",
    toAccountId: "bank",
    categoryId: undefined,
    amount: 520,
    debtClearingId: "c1",
  });
  const diff = tx({
    id: "c1",
    type: "income",
    accountId: "amy",
    categoryId: "other",
    amount: 20,
    debtClearingId: "c1",
  });
  const all = [lend, collect, diff, lunch];

  it("刪一筆轉帳：差額一起刪，同組其他紀錄拿掉標記；復原用原樣", () => {
    const plan = planTransactionDeletion("l1", all)!;
    expect(plan.deleteIds).toEqual(["l1", "c1"]);
    expect(plan.updated).toHaveLength(1);
    expect(plan.updated[0].id).toBe("c-in");
    expect(plan.updated[0].debtClearingId).toBeUndefined();
    expect(plan.updatedOriginals).toEqual([collect]);
    expect(deletionMessage(plan.removed)).toBe("已刪除轉帳，並解除銷帳");
  });

  it("刪差額：兩筆轉帳都拿掉標記", () => {
    const plan = planTransactionDeletion("c1", all)!;
    expect(plan.deleteIds).toEqual(["c1"]);
    expect(plan.updated.map((t) => t.id).sort()).toEqual(["c-in", "l1"]);
  });
});
