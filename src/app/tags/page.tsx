import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { TagManager } from "./_components/TagManager";

/** 標籤（T06）：新增、改名、刪除。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="標籤"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <TagManager />
    </>
  );
}
