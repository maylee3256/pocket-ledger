import { PageHeader } from "@/components/Layout/PageHeader";
import { SettingsPlaceholder } from "./_components/SettingsPlaceholder";
import { ThemeModeSelect } from "./_components/ThemeModeSelect";

export default function Page() {
  return (
    <>
      <PageHeader title="設定" />
      <ThemeModeSelect />
      <SettingsPlaceholder />
    </>
  );
}
