import { Check } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";
import { CATEGORY_COLOR_PRESETS, readableOn } from "@/project-library/dataTransfer/categoryColors";

const swatch =
  "flex size-9 items-center justify-center rounded-full border outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** 分類顏色：「預設」、固定色票，或用系統選色器自訂 */
export function CategoryColorPicker({
  value,
  fallback,
  fallbackUnknown,
  onChange,
}: {
  /** undefined＝用預設色 */
  value: string | undefined;
  fallback: string;
  fallbackUnknown?: boolean;
  onChange: (color: string | undefined) => void;
}) {
  const custom = value !== undefined && !CATEGORY_COLOR_PRESETS.some((p) => p.value === value);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={value === undefined}
        onClick={() => onChange(undefined)}
        className="flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:font-medium"
      >
        {!fallbackUnknown && (
          <span aria-hidden className="size-4 rounded-full" style={{ backgroundColor: fallback }} />
        )}
        預設
      </button>
      {CATEGORY_COLOR_PRESETS.map((preset) => (
        <button
          key={preset.value}
          type="button"
          aria-label={preset.label}
          aria-pressed={value === preset.value}
          onClick={() => onChange(preset.value)}
          className={swatch}
          style={{ backgroundColor: preset.value, color: readableOn(preset.value) }}
        >
          {value === preset.value && <Check className="size-4" aria-hidden />}
        </button>
      ))}
      <label
        className={cn(swatch, "relative overflow-hidden text-xs", custom && "border-primary")}
        style={custom ? { backgroundColor: value, color: readableOn(value) } : undefined}
      >
        自訂
        <input
          type="color"
          aria-label="自訂顏色"
          value={value ?? fallback}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
