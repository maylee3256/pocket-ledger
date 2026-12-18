import { PageHeader } from "@/components/Layout/PageHeader";
import { CsvImport } from "./_components/CsvImport";

/** D04：匯入其他記帳 App 匯出的 CSV。入口在設定頁 */
export default function Page() {
  return (
    <>
      <PageHeader title="匯入 CSV" backHref="/settings" backLabel="返回設定" />
      <CsvImport />
    </>
  );
}
