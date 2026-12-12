"use client";

import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import { useHideAmounts } from "@/project-library/contexts/HideAmountsProvider";

/** 頁首的眼睛按鈕：一鍵隱藏／顯示所有金額（S03） */
export function HideAmountsToggle() {
  const { hidden, setHidden } = useHideAmounts();
  const Icon = hidden ? EyeOff : Eye;
  return (
    <Button
      type="button"
      variant="ghost"
      // 44pt 觸控目標
      className="size-11 text-muted-foreground"
      aria-label={hidden ? "顯示金額" : "隱藏金額"}
      aria-pressed={hidden}
      onClick={() => setHidden(!hidden)}
    >
      <Icon className="size-5" aria-hidden />
    </Button>
  );
}
