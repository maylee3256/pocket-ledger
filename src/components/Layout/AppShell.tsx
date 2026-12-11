import type { ReactNode } from "react";
import { BottomTabBar } from "./BottomTabBar";

/** 手機版外框：內容區 + 固定在底部的分頁列。寬螢幕時置中限制寬度。 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col">
      {/* 底部留出分頁列高度，內容才不會被擋住 */}
      <main className="flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))]">{children}</main>
      <BottomTabBar />
    </div>
  );
}
