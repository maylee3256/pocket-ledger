import { PageHeader } from "@/components/Layout/PageHeader";
import { BudgetManager } from "./_components/BudgetManager";

/** X05 預算：每月進度與管理。入口在設定頁與首頁的預算提示，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="預算" backHref="/settings" backLabel="返回設定" />
      <BudgetManager />
    </>
  );
}
