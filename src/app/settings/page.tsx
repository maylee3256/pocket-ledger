import { CalendarRange, Hash, PiggyBank, Repeat } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { BackupSection } from "./_components/BackupSection";
import { CategoriesLink } from "./_components/CategoriesLink";
import { FeatureLink } from "./_components/FeatureLink";
import { CsvImportLink } from "./_components/CsvImportLink";
import { DebtsLink } from "./_components/DebtsLink";
import { ProjectsLink } from "./_components/ProjectsLink";
import { StorageStatus } from "./_components/StorageStatus";
import { ThemeModeSelect } from "./_components/ThemeModeSelect";

export default function Page() {
  return (
    <>
      <PageHeader title="設定" />
      <ThemeModeSelect />
      <StorageStatus />
      <BackupSection />
      <CategoriesLink />
      <ProjectsLink />
      <FeatureLink
        href="/tags"
        icon={Hash}
        label="標籤"
      />
      <FeatureLink
        href="/recurring"
        icon={Repeat}
        label="週期交易"
      />
      <FeatureLink
        href="/installments"
        icon={CalendarRange}
        label="分期"
      />
      <FeatureLink
        href="/budgets"
        icon={PiggyBank}
        label="預算"
      />
      <DebtsLink />
      <CsvImportLink />
    </>
  );
}
