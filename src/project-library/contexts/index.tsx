"use client";

import type { ReactNode } from "react";
import { AccentColorProvider } from "./AccentColorProvider";
import { ThemeProvider } from "./ThemeProvider";
import { LedgerUIStoreProvider } from "./zustand/LedgerUIStoreContext";

/**
 * App 全部的 Provider，依「靜態 → 低更新 → 高更新」由外而內包。
 * 之後的 LedgerSource（Dexie）與 LedgerDataStore 加在 Theme 與 UIStore 之間。
 */
export function AppProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AccentColorProvider>
        <LedgerUIStoreProvider>{children}</LedgerUIStoreProvider>
      </AccentColorProvider>
    </ThemeProvider>
  );
}
