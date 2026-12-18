import type { ReactNode } from "react";
import type { Route } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { HideAmountsToggle } from "./HideAmountsToggle";

/**
 * 各頁頂部標題列；sticky 並避開瀏海。右側固定有隱藏金額的切換（S03），各頁的 actions 排在它左邊。
 * 有 backHref 時標題前加「‹」，點標題返回上一層（子頁用）。
 */
export function PageHeader({
  title,
  actions,
  backHref,
  backLabel = "返回",
}: {
  title: string;
  actions?: ReactNode;
  backHref?: Route;
  /** 返回連結給螢幕閱讀器的說明，例如「返回帳戶」 */
  backLabel?: string;
}) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-4 pt-safe backdrop-blur">
      {backHref ? (
        <h1 className="-ml-2 min-w-0 text-lg font-semibold">
          <Link
            href={backHref}
            aria-label={`${backLabel}：${title}`}
            className="flex min-h-11 min-w-0 items-center gap-0.5 rounded-md py-3 pr-2 outline-none focus-visible:bg-muted active:bg-muted"
          >
            <ChevronLeft className="size-5 shrink-0" aria-hidden />
            <span className="truncate">{title}</span>
          </Link>
        </h1>
      ) : (
        <h1 className="min-w-0 truncate py-3 text-lg font-semibold">{title}</h1>
      )}
      <div className="-mr-2 flex shrink-0 items-center gap-1">
        {actions}
        <HideAmountsToggle />
      </div>
    </header>
  );
}
