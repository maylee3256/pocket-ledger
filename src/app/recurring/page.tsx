import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { RecurringManager } from "./_components/RecurringManager";

/** X01 週期交易：規則列表與管理。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="週期交易"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <RecurringManager />
    </>
  );
}
