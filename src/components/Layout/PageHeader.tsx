import type { ReactNode } from "react";

/** 各頁頂部標題列；sticky 並避開瀏海 */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/95 px-4 pt-safe backdrop-blur">
      <h1 className="py-3 text-lg font-semibold">{title}</h1>
      {actions}
    </header>
  );
}
