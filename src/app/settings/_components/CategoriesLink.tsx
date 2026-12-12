import { ChevronRight, Tags } from "lucide-react";
import Link from "next/link";

export function CategoriesLink() {
  return (
    <section className="p-4">
      <Link
        href="/settings/categories"
        className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium hover:bg-muted"
      >
        <Tags className="size-5 text-primary" aria-hidden />
        <span className="flex-1">分類管理</span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
