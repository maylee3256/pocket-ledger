import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { TemplateManager } from "./_components/TemplateManager";

/** 記帳範本（T09）：列表、改名、刪除；點一個範本直接開記帳表單。入口在設定頁 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="記帳範本"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <TemplateManager />
    </>
  );
}
