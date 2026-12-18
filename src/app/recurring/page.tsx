import { PageHeader } from "@/components/Layout/PageHeader";
import { RecurringManager } from "./_components/RecurringManager";

/** X01 週期交易：規則列表與管理。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="週期交易" backHref="/settings" backLabel="返回設定" />
      <RecurringManager />
    </>
  );
}
