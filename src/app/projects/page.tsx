import { PageHeader } from "@/components/Layout/PageHeader";
import { ProjectManager } from "./_components/ProjectManager";

/** 專案（X04）：列表與管理。入口在設定頁與報表頁（components/Project/ProjectsLink），不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="專案" backHref="/settings" backLabel="返回設定" />
      <ProjectManager />
    </>
  );
}
