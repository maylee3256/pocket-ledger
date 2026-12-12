"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/libs/design-system/components/button";
import { readPwaStatus, requestPersistentStorage } from "@/project-library/pwa/browser";
import { describeServiceWorker, formatUsage, type PwaStatus } from "@/project-library/pwa/status";

/** 設定頁「離線與儲存」：讓使用者確認資料不會被 iOS 輕易清掉、App 能離線開啟。 */
export function StorageStatus() {
  const [status, setStatus] = useState<PwaStatus | null>(null);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      readPwaStatus()
        .then((s) => {
          if (!cancelled) setStatus(s);
        })
        .catch((error) => console.error("讀取儲存狀態失敗", error));
    };
    refresh();
    // SW 第一次安裝或更新完成時，狀態會改變
    const sw = "serviceWorker" in navigator ? navigator.serviceWorker : null;
    sw?.ready.then(refresh).catch(() => {});
    sw?.addEventListener("controllerchange", refresh);
    return () => {
      cancelled = true;
      sw?.removeEventListener("controllerchange", refresh);
    };
  }, []);

  const handlePersist = async () => {
    setRequesting(true);
    try {
      await requestPersistentStorage();
      setStatus(await readPwaStatus());
    } finally {
      setRequesting(false);
    }
  };

  return (
    <section className="space-y-2 p-4">
      <h2 className="text-sm font-medium">離線與儲存</h2>
      {status == null ? (
        <p className="text-sm text-muted-foreground">檢查中…</p>
      ) : (
        <dl className="divide-y rounded-lg border text-sm">
          <Row label="開啟方式">
            {status.standalone ? "主畫面 App" : "瀏覽器（請先加入主畫面再記帳）"}
          </Row>
          <Row label="持久儲存">
            {status.persisted == null ? (
              "此瀏覽器不支援"
            ) : status.persisted ? (
              "已啟用"
            ) : (
              <span className="flex items-center justify-end gap-2">
                未啟用
                <Button size="xs" variant="outline" disabled={requesting} onClick={handlePersist}>
                  要求啟用
                </Button>
              </span>
            )}
          </Row>
          <Row label="已使用 / 可用">{formatUsage(status.usage, status.quota) ?? "無法取得"}</Row>
          <Row label="離線快取">
            {describeServiceWorker(status.serviceWorker, status.controlled)}
            {status.cacheVersion && (
              <span className="block text-xs text-muted-foreground tabular-nums">
                版本 {status.cacheVersion}
              </span>
            )}
          </Row>
        </dl>
      )}
      {status?.persisted === false && (
        <p className="text-xs text-muted-foreground">
          未啟用時 iOS 可能在空間不足或久未使用時清除資料，請定期匯出備份。
        </p>
      )}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3 py-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
