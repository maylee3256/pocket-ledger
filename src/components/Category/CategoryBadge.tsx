import { cn } from "@/libs/shared-library/utils";
import { readableOn } from "@/project-library/dataTransfer/categoryColors";
import type { ReactNode } from "react";

/** 分類色的圓形底；沒給顏色（轉帳、未分類）用中性色 */
export function CategoryBadge({
  color,
  className,
  children,
}: {
  color: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full",
        !color && "bg-muted text-muted-foreground",
        className,
      )}
      style={color ? { backgroundColor: color, color: readableOn(color) } : undefined}
    >
      {children}
    </span>
  );
}
