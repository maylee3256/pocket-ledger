import { ChevronRight, FolderKanban } from "lucide-react";
import Link from "next/link";

/**
 * 專案（X04）的入口，放在分類管理旁邊。不放底部分頁列：專案是偶爾才用的分組。
 * 專案頁返回鍵固定回設定，所以目前只有這一個入口；R05 若要從報表頁進來，再把這個元件搬到 components/。
 */
export function ProjectsLink({ description }: { description?: string }) {
  return (
    <section className="px-4 pb-4">
      <Link
        href="/projects"
        className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium hover:bg-muted"
      >
        <FolderKanban className="size-5 text-primary" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span>專案</span>
          {description && (
            <span className="text-xs font-normal text-muted-foreground">{description}</span>
          )}
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
