import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { DebtManager } from "./_components/DebtManager";

/** 應收應付（X03）：每個往來對象的未結金額。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="應收應付"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <DebtManager />
    </>
  );
}
