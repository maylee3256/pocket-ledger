/** 自訂報表的存取（localStorage）。報表頁與備份／還原共用 */
import { parseCustomReports, type CustomReport } from "../dataTransfer/customReport";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

const listeners = new Set<() => void>();
export function subscribeStored(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** 寫不進 localStorage 時改記在記憶體，至少這次開啟期間有效 */
const fallback = new Map<string, string>();
export function readStored(key: string): string | null {
  const memory = fallback.get(key);
  if (memory !== undefined) return memory;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    fallback.delete(key);
  } catch {
    fallback.set(key, value);
  }
  listeners.forEach((l) => l());
}

export const readCustomReports = (): CustomReport[] =>
  parseCustomReports(readStored(LOCAL_STORAGE_KEYS.customReports));

export const writeCustomReports = (reports: readonly CustomReport[]) =>
  writeStored(LOCAL_STORAGE_KEYS.customReports, JSON.stringify(reports));
