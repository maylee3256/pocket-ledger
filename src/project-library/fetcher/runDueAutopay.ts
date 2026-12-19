import type { CardAutopayRunResult, LedgerSource, RunCardAutopayOptions } from "./LedgerSource";

/** 同一個 source 正在跑的自動扣繳，合併同時觸發的呼叫（同 runDueRecurring）；不重複由 runCardAutopay 本身保證 */
const inFlight = new WeakMap<LedgerSource, Promise<CardAutopayRunResult>>();

/** 信用卡自動扣繳：替到期、已對帳完的帳單產生繳款，回傳新增筆數 */
export function runDueAutopay(
  source: LedgerSource,
  options: RunCardAutopayOptions,
): Promise<CardAutopayRunResult> {
  const running = inFlight.get(source);
  if (running) return running;
  const task = source.runCardAutopay(options).finally(() => inFlight.delete(source));
  inFlight.set(source, task);
  return task;
}
