import { PageHeader } from "@/components/Layout/PageHeader";
import { TagManager } from "./_components/TagManager";

/** 標籤（T06）：新增、改名、刪除。入口在設定頁，不在底部分頁列 */
export default function Page() {
  return (
    <>
      <PageHeader title="標籤" backHref="/settings" backLabel="返回設定" />
      <TagManager />
    </>
  );
}
