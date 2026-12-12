import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

/**
 * X05 首頁預算提示按過「知道了」的 key，存 localStorage（只是畫面偏好，不進備份檔）。
 * 只保留最近的幾十個，避免一直累積。
 */

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const CHANGE_EVENT = "pocket-ledger:dismissed-budget-alerts-changed";
const MAX_KEYS = 50;
const EMPTY: readonly string[] = [];

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** 回傳原始字串，給 useSyncExternalStore 比對（字串相同就不重繪） */
export function readDismissedBudgetAlertsRaw(
  storage: StorageLike | null = defaultStorage(),
): string | null {
  return storage?.getItem(LOCAL_STORAGE_KEYS.dismissedBudgetAlerts) ?? null;
}

export function parseDismissedBudgetAlerts(raw: string | null): readonly string[] {
  if (!raw) return EMPTY;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function dismissBudgetAlerts(
  keys: readonly string[],
  storage: StorageLike | null = defaultStorage(),
): void {
  const current = parseDismissedBudgetAlerts(readDismissedBudgetAlertsRaw(storage));
  const next = [...new Set([...current, ...keys])].slice(-MAX_KEYS);
  try {
    storage?.setItem(LOCAL_STORAGE_KEYS.dismissedBudgetAlerts, JSON.stringify(next));
  } catch (error) {
    console.error("記錄預算提示失敗", error);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeDismissedBudgetAlerts(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === LOCAL_STORAGE_KEYS.dismissedBudgetAlerts) listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
