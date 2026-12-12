"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AddTransactionButton } from "@/components/Transaction/AddTransactionButton";
import { NAV_ITEMS, type NavItem } from "@/project-library/config/navigation";
import { cn } from "@/libs/shared-library/utils";

/** 「＋」記帳鈕插在分頁中間，左右各半 */
const SPLIT = Math.ceil(NAV_ITEMS.length / 2);

export function BottomTabBar() {
  const pathname = usePathname();
  // trailingSlash 下 pathname 可能是 /reports/，比對前去掉結尾斜線
  const current = pathname.replace(/\/$/, "") || "/";
  const renderItem = ({ href, label, icon: Icon }: NavItem) => {
    const active = href === "/" ? current === "/" : current.startsWith(href);
    return (
      <li key={href}>
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex h-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground",
            active && "text-primary",
          )}
        >
          <Icon className="size-5" aria-hidden />
          {label}
        </Link>
      </li>
    );
  };

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-safe backdrop-blur">
      <ul
        className="mx-auto grid h-16 max-w-md"
        style={{ gridTemplateColumns: `repeat(${NAV_ITEMS.length + 1}, minmax(0, 1fr))` }}
      >
        {NAV_ITEMS.slice(0, SPLIT).map(renderItem)}
        <li className="flex items-center justify-center">
          <AddTransactionButton />
        </li>
        {NAV_ITEMS.slice(SPLIT).map(renderItem)}
      </ul>
    </nav>
  );
}
