import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

/**
 * 最後一次成功匯出 JSON 備份的時間（D01 寫入，D02 備份提醒讀取）。
 * 存 localStorage 而不是 IndexedDB：還原備份會整個覆蓋 IndexedDB，備份紀錄不該跟著被換掉；
 * 而且 iOS 清除網站資料時兩者會一起消失，「沒有紀錄」本來就該視為需要備份。
 */

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** 同一分頁內寫入時通知（storage 事件只會發給其他分頁） */
const CHANGE_EVENT = "pocket-ledger:last-backup-changed";

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Safari 某些隱私設定下存取 localStorage 會丟錯
    return null;
  }
}

/** 讀取最後備份時間（epoch 毫秒）；沒有紀錄或值壞掉回 null */
export function readLastBackupAt(storage: StorageLike | null = defaultStorage()): number | null {
  const value = storage?.getItem(LOCAL_STORAGE_KEYS.lastBackupAt);
  if (value == null) return null;
  const at = Number(value);
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** 記錄最後備份時間；寫入失敗（例如空間不足）只記 log，不影響匯出本身 */
export function writeLastBackupAt(
  at: number,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(LOCAL_STORAGE_KEYS.lastBackupAt, String(at));
  } catch (error) {
    console.error("記錄備份時間失敗", error);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** 給 useSyncExternalStore：本分頁寫入或其他分頁改動時通知 */
export function subscribeLastBackupAt(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === LOCAL_STORAGE_KEYS.lastBackupAt) listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
