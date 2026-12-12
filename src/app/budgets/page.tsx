import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { BudgetManager } from "./_components/BudgetManager";

/** X05 預算：每月進度與管理。入口在設定頁與首頁的預算提示，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="預算"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <BudgetManager />
    </>
  );
}
