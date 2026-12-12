import { ChevronRight, FileInput } from "lucide-react";
import Link from "next/link";

/** D04 匯入 CSV 的入口。畫面不寫來源 App 的名稱（docs/plan.md「不能做」），只描述檔案格式 */
export function CsvImportLink() {
  return (
    <section className="px-4 pb-4">
      <Link
        href="/settings/import"
        className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium hover:bg-muted"
      >
        <FileInput className="size-5 text-primary" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span>從其他記帳 App 匯入</span>
          <span className="text-xs font-normal text-muted-foreground">
            匯入 CSV，自動建立帳戶、分類與專案
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
