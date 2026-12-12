"use client";

import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { formatAmountForDisplay } from "../dataTransfer/money";
import { LOCAL_STORAGE_KEYS } from "../enum/localStorageKeys";

export interface HideAmountsState {
  /** true 時畫面上所有金額都要遮蔽 */
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
}

/**
 * 匯出 context 本身是為了讓單元測試能直接指定狀態；App 內請用 HideAmountsProvider。
 */
export const HideAmountsContext = createContext<HideAmountsState | null>(null);

// 與 ThemeProvider 相同做法：localStorage 用 useSyncExternalStore 讀。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function getSnapshot(): boolean {
  try {
    return localStorage.getItem(LOCAL_STORAGE_KEYS.hideAmounts) === "1";
  } catch {
    // 讀不到偏好（隱私模式等）時寧可遮住，不要意外露出金額
    return true;
  }
}
/**
 * 伺服器（靜態輸出）與 hydrate 當下還不知道使用者的偏好，一律先「隱藏」。
 * 這樣首次載入最多短暫看到 `$***`，絕不會先閃出真實金額再被遮住；
 * hydrate 後 useSyncExternalStore 會換成 localStorage 的實際值。
 * （帳目本來就要等 IndexedDB 非同步讀完才有數字，所以沒開隱藏的人幾乎看不到這段 `***`。）
 */
const getServerSnapshot = (): boolean => true;

function setHidden(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(LOCAL_STORAGE_KEYS.hideAmounts, "1");
    else localStorage.removeItem(LOCAL_STORAGE_KEYS.hideAmounts);
  } catch {
    // 寫入失敗（儲存空間滿等）時狀態維持 localStorage 原值，不另外記在記憶體裡
  }
  listeners.forEach((l) => l());
}

/** 隱藏金額（S03）：狀態存 localStorage，重開 App 仍保持。 */
export function HideAmountsProvider({ children }: { children: ReactNode }) {
  const hidden = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <HideAmountsContext.Provider value={{ hidden, setHidden }}>
      {children}
    </HideAmountsContext.Provider>
  );
}

export function useHideAmounts(): HideAmountsState {
  const ctx = useContext(HideAmountsContext);
  if (!ctx) throw new Error("useHideAmounts 必須在 HideAmountsProvider 內使用");
  return ctx;
}

/**
 * 非 React 文字（toast、aria-label、title、圖表軸與 tooltip）用的金額格式化函式，
 * 會跟著隱藏狀態輸出 `$***`。畫面上的金額請用 components/Money。
 */
export function useAmountFormatter(): (amount: number, currency?: string) => string {
  const { hidden } = useHideAmounts();
  return useCallback(
    (amount: number, currency?: string) => formatAmountForDisplay(amount, currency, hidden),
    [hidden],
  );
}
