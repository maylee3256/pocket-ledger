"use client";

import { useMemo, useSyncExternalStore } from "react";
import { LOCAL_STORAGE_KEYS } from "@/project-library/enum/localStorageKeys";

const KEY = LOCAL_STORAGE_KEYS.collapsedAccountGroups;

// 與 ThemeProvider 相同做法：localStorage 用 useSyncExternalStore 讀。
// 快照回傳原始字串（字串比較才穩定，不會每次 render 都是新陣列），解析交給 useMemo。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
/** localStorage 寫不進去（私密瀏覽、空間不足）時改記在記憶體，至少這次開啟期間能收合 */
let fallback: string | null = null;
function getSnapshot(): string | null {
  if (fallback !== null) return fallback;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
// 靜態輸出時伺服器端一律全部展開，hydrate 後才套用記住的收合狀態
const getServerSnapshot = (): string | null => null;

/** localStorage 被改成奇怪的值時當作全部展開 */
function parse(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * 帳戶頁收合中的群組（A02）。記的是群組 key（名稱；未分組為空字串），
 * 群組改名或刪光後留下的舊 key 無害，下次切換時會一併寫回，不另外清理。
 */
export function useCollapsedAccountGroups(): {
  collapsed: ReadonlySet<string>;
  toggle: (key: string) => void;
} {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const collapsed = useMemo(() => parse(raw), [raw]);

  function toggle(key: string) {
    const next = new Set(parse(getSnapshot()));
    if (next.has(key)) next.delete(key);
    else next.add(key);
    const value = JSON.stringify([...next]);
    try {
      localStorage.setItem(KEY, value);
    } catch {
      fallback = value;
    }
    listeners.forEach((l) => l());
  }

  return { collapsed, toggle };
}
