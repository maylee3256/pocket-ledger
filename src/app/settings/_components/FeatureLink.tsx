import type { Route } from "next";
import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";

/**
 * 設定頁的功能入口列（X01 週期交易、X05 預算）。跟 ProjectsLink 長得一樣，
 * 只是 href、圖示、文字改成參數；這些頁面偶爾才用，不放底部分頁列。
 */
export function FeatureLink({
  href,
  icon: Icon,
  label,
  description,
}: {
  href: Route;
  icon: LucideIcon;
  label: string;
  description?: string;
}) {
  return (
    <section className="px-4 pb-4">
      <Link
        href={href}
        className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium hover:bg-muted"
      >
        <Icon className="size-5 text-primary" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span>{label}</span>
          {description && (
            <span className="text-xs font-normal text-muted-foreground">{description}</span>
          )}
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
