"use client";

import { useSyncExternalStore } from "react";
import { LOCAL_STORAGE_KEYS } from "@/project-library/enum/localStorageKeys";

/** 首頁的檢視方式（L03）：依日期分組的列表，或月曆 */
export type HomeViewMode = "list" | "calendar";

const KEY = LOCAL_STORAGE_KEYS.homeViewMode;

// 與 useCollapsedAccountGroups 相同做法：localStorage 用 useSyncExternalStore 讀，切換後重開 App 仍記得。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
/** localStorage 寫不進去（私密瀏覽、空間不足）時改記在記憶體，至少這次開啟期間能切換 */
let fallback: HomeViewMode | null = null;
function getSnapshot(): HomeViewMode {
  if (fallback) return fallback;
  try {
    return localStorage.getItem(KEY) === "calendar" ? "calendar" : "list";
  } catch {
    return "list";
  }
}
// 靜態輸出時伺服器端一律是列表，hydrate 後才換成記住的選擇
const getServerSnapshot = (): HomeViewMode => "list";

function setMode(mode: HomeViewMode) {
  try {
    localStorage.setItem(KEY, mode);
    fallback = null;
  } catch {
    fallback = mode;
  }
  listeners.forEach((l) => l());
}

export function useHomeViewMode(): [HomeViewMode, (mode: HomeViewMode) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), setMode];
}
