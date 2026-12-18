import { PageHeader } from "@/components/Layout/PageHeader";
import { CategoryManager } from "./_components/CategoryManager";

export default function Page() {
  return (
    <>
      <PageHeader title="分類" backHref="/settings" backLabel="返回設定" />
      <CategoryManager />
    </>
  );
}
