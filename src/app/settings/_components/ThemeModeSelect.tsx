"use client";

import { Button } from "@/libs/design-system/components/button";
import { useTheme, type ThemeMode } from "@/project-library/contexts/ThemeProvider";

const OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "跟隨系統" },
  { value: "light", label: "淺色" },
  { value: "dark", label: "深色" },
];

export function ThemeModeSelect() {
  const { mode, setMode } = useTheme();
  return (
    <section className="space-y-2 p-4">
      <h2 className="text-sm font-medium">外觀</h2>
      <div className="grid grid-cols-3 gap-2">
        {OPTIONS.map((o) => (
          <Button
            key={o.value}
            variant={mode === o.value ? "default" : "outline"}
            aria-pressed={mode === o.value}
            onClick={() => setMode(o.value)}
          >
            {o.label}
          </Button>
        ))}
      </div>
    </section>
  );
}
