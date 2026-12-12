import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { ProjectManager } from "./_components/ProjectManager";

/** 專案（X04）：列表與管理。入口在設定頁與報表頁（components/Project/ProjectsLink），不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="專案"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <ProjectManager />
    </>
  );
}
