import { createElement } from "react";
import type { LucideProps } from "lucide-react";
import { getCategoryIcon } from "./categoryIcons";

/** 依 Category.icon 名稱畫出圖示；未知名稱顯示預設圖示 */
export function CategoryIcon({ name, ...props }: { name: string | undefined } & LucideProps) {
  // 圖示元件來自模組層級的固定對照表，不是每次 render 新建的元件，所以用 createElement 取用
  return createElement(getCategoryIcon(name), { "aria-hidden": true, ...props });
}
