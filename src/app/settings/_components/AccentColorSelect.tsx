"use client";

import type { CSSProperties } from "react";
import { CheckIcon } from "lucide-react";
import { ACCENT_COLORS } from "@/libs/design-system/accentColors";
import { Button } from "@/libs/design-system/components/button";
import { useAccentColor } from "@/project-library/contexts/AccentColorProvider";

export function AccentColorSelect() {
  const { accent, setAccent } = useAccentColor();
  return (
    <section className="space-y-2 p-4">
      <h2 className="text-sm font-medium">主題色</h2>
      <div className="grid grid-cols-3 gap-2">
        {ACCENT_COLORS.map((c) => {
          const selected = accent === c.id;
          // 色票要顯示各自的顏色（而非目前的 --primary），所以用 inline 變數帶入色票值，
          // 並依明暗模式切換，讓使用者看到的就是套用後的樣子。
          const swatch = {
            "--swatch": c.light.primary,
            "--swatch-fg": c.light.primaryForeground,
            "--swatch-dark": c.dark.primary,
            "--swatch-fg-dark": c.dark.primaryForeground,
          } as CSSProperties;
          return (
            <Button
              key={c.id}
              variant="outline"
              aria-pressed={selected}
              onClick={() => setAccent(c.id)}
              className="h-auto flex-col gap-1.5 py-2.5 aria-pressed:border-primary aria-pressed:ring-2 aria-pressed:ring-primary/30 dark:aria-pressed:border-primary"
            >
              <span
                style={swatch}
                className="flex size-7 items-center justify-center rounded-full bg-(--swatch) text-(--swatch-fg) dark:bg-(--swatch-dark) dark:text-(--swatch-fg-dark)"
                aria-hidden
              >
                {selected && <CheckIcon className="size-4" strokeWidth={3} />}
              </span>
              {c.label}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
