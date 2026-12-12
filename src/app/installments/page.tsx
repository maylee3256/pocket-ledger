import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { InstallmentManager } from "./_components/InstallmentManager";

/** X02 分期：分期列表與管理。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="分期"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <InstallmentManager />
    </>
  );
}
