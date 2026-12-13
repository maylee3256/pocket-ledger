import { Bookmark, CalendarRange, Hash, PiggyBank, Repeat } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { AccentColorSelect } from "./_components/AccentColorSelect";
import { BackupSection } from "./_components/BackupSection";
import { CategoriesLink } from "./_components/CategoriesLink";
import { FeatureLink } from "./_components/FeatureLink";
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
      <FeatureLink
        href="/tags"
        icon={Hash}
        label="標籤"
        description="一筆可貼多個，例如報帳、生日；搜尋可依標籤篩選"
      />
      <FeatureLink
        href="/templates"
        icon={Bookmark}
        label="記帳範本"
        description="常記的交易存成範本，記帳時一鍵帶入"
      />
      <FeatureLink
        href="/recurring"
        icon={Repeat}
        label="週期交易"
        description="房租、訂閱等，開啟 App 時自動記到今天"
      />
      <FeatureLink
        href="/installments"
        icon={CalendarRange}
        label="分期"
        description="信用卡分期等，輸入總額與期數，一次記好每一期"
      />
      <FeatureLink
        href="/budgets"
        icon={PiggyBank}
        label="預算"
        description="每月總預算或分類、專案預算，接近上限時提示"
      />
      <DebtsLink />
      <CsvImportLink />
      <SettingsPlaceholder />
    </>
  );
}
