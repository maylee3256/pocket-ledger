import { Suspense } from "react";
import { ProjectDetail } from "./_components/ProjectDetail";

/**
 * 專案頁（X04）：/projects/detail?id=<專案 id>。
 * 靜態輸出不支援動態路由，專案 id 放 query string；ProjectDetail 用 useSearchParams 讀，
 * 外面包 Suspense，頁面殼仍能靜態產生（同 A06 帳戶明細）。
 */
export default function Page() {
  return (
    <Suspense>
      <ProjectDetail />
    </Suspense>
  );
}
