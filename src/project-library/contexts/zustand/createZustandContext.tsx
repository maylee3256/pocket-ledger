"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useStore, type StoreApi } from "zustand";

/**
 * 建立「Provider 範圍內」的 zustand store：每個 Provider 掛載時各建一份，
 * 不是模組層級的全域單例，測試與多實例時不會互相污染。
 *
 * 用法：
 *   const [Provider, useXxxStore] = createZustandContext(() => createStore(...));
 *   const month = useXxxStore((s) => s.month);
 */
export function createZustandContext<TState>(createStore: () => StoreApi<TState>) {
  const Context = createContext<StoreApi<TState> | null>(null);

  function Provider({ children }: { children: ReactNode }) {
    // useState 的初始化函式只跑一次，確保 store 不會每次 render 重建
    const [store] = useState(createStore);
    return <Context.Provider value={store}>{children}</Context.Provider>;
  }

  function useContextStore<TSelected>(selector: (state: TState) => TSelected): TSelected {
    const store = useContext(Context);
    if (!store) throw new Error("store hook 必須在對應的 Provider 內使用");
    return useStore(store, selector);
  }

  return [Provider, useContextStore] as const;
}
