"use client";

import { Share } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import type { useFileExport } from "./useFileExport";

/** Safari 拒絕開分享選單時顯示：檔案已準備好，再按一次「儲存」就會開分享選單 */
export function PendingSaveBar({ exporter }: { exporter: ReturnType<typeof useFileExport> }) {
  if (!exporter.pending) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
      <span className="min-w-0 break-all">已準備好 {exporter.pending.name}</span>
      <span className="flex shrink-0 gap-1">
        <Button size="sm" variant="ghost" onClick={exporter.dismiss}>
          取消
        </Button>
        <Button size="sm" onClick={exporter.retry}>
          <Share aria-hidden />
          儲存
        </Button>
      </span>
    </div>
  );
}
