"use client";

import type { ReactNode } from "react";
import { AccentColorProvider } from "./AccentColorProvider";
import { HideAmountsProvider } from "./HideAmountsProvider";
import { LedgerSourceProvider } from "./LedgerSourceProvider";
import { ThemeProvider } from "./ThemeProvider";
import { LedgerUIStoreProvider } from "./zustand/LedgerUIStoreContext";

/**
 * App 全部的 Provider，依「靜態 → 低更新 → 高更新」由外而內包。
 * LedgerSourceProvider（Dexie）放在 Theme 與 UIStore 之間：資料來源只建立一次，重繪少。
 */
export function AppProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AccentColorProvider>
        <HideAmountsProvider>
          <LedgerSourceProvider>
            <LedgerUIStoreProvider>{children}</LedgerUIStoreProvider>
          </LedgerSourceProvider>
        </HideAmountsProvider>
      </AccentColorProvider>
    </ThemeProvider>
  );
}
