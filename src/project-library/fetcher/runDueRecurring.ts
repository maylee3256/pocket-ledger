import type { RecurringRunResult } from "../dataTransfer/recurring";
import type { LedgerSource, RunRecurringOptions } from "./LedgerSource";

/**
 * 同一個 source 正在跑的補產生。StrictMode 連跑兩次 effect、開啟與回到前景同時觸發時，
 * 共用同一個 Promise，少一次資料庫交易；就算沒共用到（例如另一個分頁），
 * runRecurringRules 本身也保證不重複（見 dataTransfer/recurring.ts 檔頭）。
 */
const inFlight = new WeakMap<LedgerSource, Promise<RecurringRunResult>>();

/** X01：補產生到期的週期交易，回傳新增筆數 */
export function runDueRecurring(
  source: LedgerSource,
  options: RunRecurringOptions,
): Promise<RecurringRunResult> {
  const running = inFlight.get(source);
  if (running) return running;
  const task = source.runRecurringRules(options).finally(() => inFlight.delete(source));
  inFlight.set(source, task);
  return task;
}
