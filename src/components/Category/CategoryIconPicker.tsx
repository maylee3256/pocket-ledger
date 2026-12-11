"use client";

import { cn } from "@/libs/shared-library/utils";
import { CATEGORY_ICONS } from "./categoryIcons";

/** 圖示格狀選單；value 是 lucide kebab-case 名稱。分類管理頁使用，之後記帳表單也可共用 */
export function CategoryIconPicker({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (name: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label="圖示" className="grid grid-cols-7 gap-1.5">
      {CATEGORY_ICONS.map(({ name, label, icon: Icon }) => {
        const selected = value === name;
        return (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange(name)}
            className={cn(
              "flex aspect-square items-center justify-center rounded-lg border border-transparent text-muted-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-5" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
