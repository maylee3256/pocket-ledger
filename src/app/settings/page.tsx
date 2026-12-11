import { PageHeader } from "@/components/Layout/PageHeader";
import { SettingsPlaceholder } from "./_components/SettingsPlaceholder";
import { StorageStatus } from "./_components/StorageStatus";
import { ThemeModeSelect } from "./_components/ThemeModeSelect";

export default function Page() {
  return (
    <>
      <PageHeader title="設定" />
      <ThemeModeSelect />
      <StorageStatus />
      <SettingsPlaceholder />
    </>
  );
}
