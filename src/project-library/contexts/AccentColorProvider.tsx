"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  isAccentColorId,
  type AccentColorId,
} from "@/libs/design-system/accentColors";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

const AccentColorContext = createContext<{
  accent: AccentColorId;
  setAccent: (a: AccentColorId) => void;
} | null>(null);

// 與 ThemeProvider 相同做法：localStorage 用 useSyncExternalStore 讀，
// 伺服器快照固定為預設色，hydrate 後才換成實際值，避免 hydration 不一致。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function getSnapshot(): AccentColorId {
  const v = localStorage.getItem(LOCAL_STORAGE_KEYS.accentColor);
  return isAccentColorId(v) ? v : DEFAULT_ACCENT_COLOR;
}
const getServerSnapshot = (): AccentColorId => DEFAULT_ACCENT_COLOR;

function setAccent(a: AccentColorId) {
  localStorage.setItem(LOCAL_STORAGE_KEYS.accentColor, a);
  listeners.forEach((l) => l());
}

/**
 * 強調色：在 <html> 設 data-accent（tokens.css 依此切換 --primary 等變數）。
 * 首次渲染前的閃爍由 layout 裡的 accentInitScript 處理。
 */
export function AccentColorProvider({ children }: { children: ReactNode }) {
  const accent = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  return (
    <AccentColorContext.Provider value={{ accent, setAccent }}>
      {children}
    </AccentColorContext.Provider>
  );
}

export function useAccentColor() {
  const ctx = useContext(AccentColorContext);
  if (!ctx) throw new Error("useAccentColor 必須在 AccentColorProvider 內使用");
  return ctx;
}

/**
 * 放進 <head> 的同步腳本：在 CSS 套用前就設好 data-accent，避免先閃預設色。
 * 只接受清單內的 id，localStorage 被改成奇怪的值時退回 tokens.css 的預設。
 */
export const accentInitScript = `(function(){try{var a=localStorage.getItem("${LOCAL_STORAGE_KEYS.accentColor}");if(${JSON.stringify(ACCENT_COLORS.map((c) => c.id))}.indexOf(a)>=0)document.documentElement.setAttribute("data-accent",a)}catch(e){}})()`;
