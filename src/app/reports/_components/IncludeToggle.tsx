import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/libs/shared-library/utils";

export function IncludeToggle({
  name,
  included,
  onToggle,
  disabled,
  className,
}: {
  name: string;
  included: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const Icon = included ? Eye : EyeOff;
  return (
    <button
      type="button"
      aria-pressed={included}
      aria-label={`${name}納入合計與平均`}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed",
        included ? "text-primary" : "text-muted-foreground",
        className,
      )}
    >
      <Icon aria-hidden className="size-4" />
    </button>
  );
}
