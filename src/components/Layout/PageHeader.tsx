import type { ReactNode } from "react";
import { HideAmountsToggle } from "./HideAmountsToggle";

/** 各頁頂部標題列；sticky 並避開瀏海。右側固定有隱藏金額的切換（S03），各頁的 actions 排在它左邊 */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-4 pt-safe backdrop-blur">
      <h1 className="min-w-0 truncate py-3 text-lg font-semibold">{title}</h1>
      <div className="-mr-2 flex shrink-0 items-center gap-1">
        {actions}
        <HideAmountsToggle />
      </div>
    </header>
  );
}
