import { PageHeader } from "@/components/Layout/PageHeader";
import { DebtManager } from "./_components/DebtManager";

/** 應收應付（X03）：每個往來對象的未結金額。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="應收應付" backHref="/settings" backLabel="返回設定" />
      <DebtManager />
    </>
  );
}
