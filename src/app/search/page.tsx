import { Suspense } from "react";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { TransactionSearch } from "./_components/TransactionSearch";

/**
 * 搜尋與篩選（L02）。從首頁標題列的搜尋鈕進入，不佔底部分頁列。
 * 條件放在 query string（靜態輸出沒有動態路由）；讀 useSearchParams 的元件包在 Suspense 裡，
 * 標題列仍能預先輸出成靜態 HTML。
 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="搜尋"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/">
              <ChevronLeft /> 明細
            </Link>
          </Button>
        }
      />
      <Suspense>
        <TransactionSearch />
      </Suspense>
    </>
  );
}
