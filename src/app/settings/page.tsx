import { PageHeader } from "@/components/Layout/PageHeader";
import { AccentColorSelect } from "./_components/AccentColorSelect";
import { BackupSection } from "./_components/BackupSection";
import { CategoriesLink } from "./_components/CategoriesLink";
import { CsvImportLink } from "./_components/CsvImportLink";
import { DebtsLink } from "./_components/DebtsLink";
import { ProjectsLink } from "./_components/ProjectsLink";
import { SettingsPlaceholder } from "./_components/SettingsPlaceholder";
import { StorageStatus } from "./_components/StorageStatus";
import { ThemeModeSelect } from "./_components/ThemeModeSelect";

export default function Page() {
  return (
    <>
      <PageHeader title="設定" />
      <ThemeModeSelect />
      <AccentColorSelect />
      <StorageStatus />
      <BackupSection />
      <CategoriesLink />
      <ProjectsLink description="旅行、裝修等跨分類的收支" />
      <DebtsLink />
      <CsvImportLink />
      <SettingsPlaceholder />
    </>
  );
}
