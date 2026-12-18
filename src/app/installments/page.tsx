import { PageHeader } from "@/components/Layout/PageHeader";
import { InstallmentManager } from "./_components/InstallmentManager";

/** X02 分期：分期列表與管理。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="分期" backHref="/settings" backLabel="返回設定" />
      <InstallmentManager />
    </>
  );
}
