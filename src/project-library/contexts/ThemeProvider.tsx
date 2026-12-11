"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

export type ThemeMode = "system" | "light" | "dark";

const ThemeContext = createContext<{ mode: ThemeMode; setMode: (m: ThemeMode) => void } | null>(
  null,
);

// localStorage 是 React 外部的狀態，用 useSyncExternalStore 讀：
// 靜態輸出時伺服器端快照固定是 "system"，hydrate 後才換成實際值，不會出現 hydration 不一致。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function getSnapshot(): ThemeMode {
  const v = localStorage.getItem(LOCAL_STORAGE_KEYS.themeMode);
  return v === "light" || v === "dark" ? v : "system";
}
const getServerSnapshot = (): ThemeMode => "system";

function setMode(m: ThemeMode) {
  localStorage.setItem(LOCAL_STORAGE_KEYS.themeMode, m);
  listeners.forEach((l) => l());
}

/**
 * 明暗模式：在 <html> 加減 .dark（tokens.css 依此切換）。
 * 預設跟隨系統；首次渲染前的閃爍由 layout 裡的 themeInitScript 處理。
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = mode === "dark" || (mode === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [mode]);

  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme 必須在 ThemeProvider 內使用");
  return ctx;
}

/** 放進 <head> 的同步腳本：在 React 載入前就套上 .dark，避免閃白 */
export const themeInitScript = `(function(){try{var m=localStorage.getItem("${LOCAL_STORAGE_KEYS.themeMode}");var d=m==="dark"||(m!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);if(d)document.documentElement.classList.add("dark")}catch(e){}})()`;
