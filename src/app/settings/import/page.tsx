import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { CsvImport } from "./_components/CsvImport";

/** D04：匯入其他記帳 App 匯出的 CSV。入口在設定頁 */
export default function Page() {
  return (
    <>
      <PageHeader
        title="匯入 CSV"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <CsvImport />
    </>
  );
}
