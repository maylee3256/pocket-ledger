"use client";

import { CategoryDrillPie, type CategoryDetailSource } from "@/components/Chart/CategoryDrillPie";
import { appConfig } from "@/project-library/config/appConfig";
import type { CategoryBreakdown } from "@/project-library/dataTransfer/categoryReport";
import { projectCategoryBreakdown } from "@/project-library/dataTransfer/projectReport";
import type { Category } from "@/project-library/interface/ledger";
import type { ProjectDetailData } from "./ProjectDetail";

/**
 * 專案報表（R05）：專案頁總覽下方的「分類支出」圓餅。
 * 數字規則在 dataTransfer/projectReport.ts，跟上方總覽同一套換算，加總等於總支出。
 * 圓餅直接用報表頁 R02 的共用元件 CategoryDrillPie（8 色不循環、超過併成「其他」、下方列表兼圖例），
 * 點主分類可展開到子分類（含「未細分」），子分類加總等於主分類；點到底層的分類從底部彈出該分類的交易明細。
 * 沒有支出時整個區塊不顯示（上方總覽已經寫 0）。
 */
export function ProjectReportSection({ data }: { data: ProjectDetailData }) {
  const currency = appConfig.defaultCurrency;
  const { project, transactions, accountsById, categoriesById } = data;
  const breakdown = projectCategoryBreakdown(
    project.id,
    transactions,
    [...categoriesById.values()],
    [...accountsById.values()],
    currency,
  );
  if (breakdown.total <= 0) return null;

  return (
    <CategorySection
      breakdown={breakdown}
      categories={[...categoriesById.values()]}
      currency={currency}
      detail={{
        transactions: transactions.filter((t) => t.projectId === project.id),
        accountsById,
        categoriesById,
        // 這頁的交易都屬於同一個專案，不必每列再顯示專案名稱
        projectsById: new Map(),
      }}
    />
  );
}

function CategorySection({
  breakdown,
  categories,
  currency,
  detail,
}: {
  breakdown: CategoryBreakdown;
  categories: Category[];
  currency: string;
  detail: CategoryDetailSource;
}) {
  return (
    <section aria-labelledby="project-category-title" className="space-y-2">
      <h2 id="project-category-title" className="px-1 text-sm font-semibold">
        分類支出
      </h2>
      <CategoryDrillPie
        breakdown={breakdown}
        categories={categories}
        kind="expense"
        currency={currency}
        emptyText="這個專案沒有支出"
        chartClassName="h-52"
        detail={detail}
      />
    </section>
  );
}
