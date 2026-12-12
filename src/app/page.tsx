import { Search } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { TransactionsHome } from "./_components/TransactionsHome";

/** 首頁就是記帳明細（靜態輸出不支援 redirect，所以不另外導頁） */
export default function Page() {
  return (
    <>
      <PageHeader
        title="明細"
        actions={
          // L02：搜尋與篩選另開一頁，不佔底部分頁列
          <Button variant="ghost" size="icon" aria-label="搜尋與篩選" asChild>
            <Link href="/search">
              <Search />
            </Link>
          </Button>
        }
      />
      <TransactionsHome />
    </>
  );
}
