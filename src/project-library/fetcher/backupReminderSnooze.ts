import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

/**
 * D02「稍後提醒」的隱藏期限，存 localStorage（只是畫面偏好，不進備份檔）。
 * 有效與否由 dataTransfer/backupReminder.ts 的 isSnoozeActive 判斷。
 */

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const CHANGE_EVENT = "pocket-ledger:backup-reminder-snooze-changed";

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readBackupReminderSnooze(
  storage: StorageLike | null = defaultStorage(),
): number | null {
  const value = storage?.getItem(LOCAL_STORAGE_KEYS.backupReminderSnoozeUntil);
  if (value == null) return null;
  const at = Number(value);
  return Number.isFinite(at) && at > 0 ? at : null;
}

export function writeBackupReminderSnooze(
  until: number,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(LOCAL_STORAGE_KEYS.backupReminderSnoozeUntil, String(until));
  } catch (error) {
    console.error("記錄稍後提醒失敗", error);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeBackupReminderSnooze(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === LOCAL_STORAGE_KEYS.backupReminderSnoozeUntil) listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
