import { ChevronRight, HandCoins } from "lucide-react";
import Link from "next/link";

/** 應收應付（X03）的入口。不放底部分頁列：借還款是偶爾才記的事；帳戶頁也有一列連過去 */
export function DebtsLink() {
  return (
    <section className="px-4 pb-4">
      <Link
        href="/debts"
        className="flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium hover:bg-muted"
      >
        <HandCoins className="size-5 text-primary" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span>應收應付</span>
          <span className="text-xs font-normal text-muted-foreground">
            借出、借入與還款，每個對象的未結金額
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </section>
  );
}
