import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Button } from "@/libs/design-system/components/button";
import { CategoryManager } from "./_components/CategoryManager";

export default function Page() {
  return (
    <>
      <PageHeader
        title="分類"
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings">
              <ChevronLeft /> 設定
            </Link>
          </Button>
        }
      />
      <CategoryManager />
    </>
  );
}
