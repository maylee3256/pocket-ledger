"use client";

import { LayoutGrid } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  EMPTY_FILTER,
  type CustomReport,
  type ReportType,
} from "@/project-library/dataTransfer/customReport";
import { newId } from "@/libs/shared-library/newId";
import { CompareReportView } from "./CompareReportView";
import { ReportNameSheet } from "./ReportNameSheet";
import { ReportPickerSheet } from "./ReportPickerSheet";
import { StatReportView } from "./StatReportView";
import { useStoredReports, type ReportSeedData } from "./useStoredReports";

type Naming = { title: string; name: string; report: CustomReport };

/**
 * 報表頁：上方是目前的報表，點右邊的格狀鈕從「統計／比較」清單換報表。
 * 期間與篩選直接在頁面上調整；調整過的內容可以存回報表，或另存成新的。
 * 預設報表也是一般報表，可以改、刪；刪掉的可以在選擇報表裡恢復。
 */
export function ReportsView() {
  const seed = useSeedData();
  const { reports, selectedId, select, save, remove, missingDefaults, restoreDefaults } =
    useStoredReports(seed);
  const [picking, setPicking] = useState(false);
  const [naming, setNaming] = useState<Naming>();

  if (!reports) {
    return <p className="p-4 py-8 text-center text-sm text-muted-foreground">載入中…</p>;
  }
  const report = reports.find((r) => r.id === selectedId);

  function create(type: ReportType) {
    const base = { id: newId(), name: "", filter: EMPTY_FILTER };
    setPicking(false);
    setNaming({
      title: type === "stat" ? "新增統計報表" : "新增比較報表",
      name: "",
      report:
        type === "stat"
          ? { ...base, type, unit: "month" }
          : { ...base, type, unit: "month", kind: "expense", count: 6, display: "table" },
    });
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate font-semibold">{report?.name ?? "報表"}</h2>
        <Button variant="outline" onClick={() => setPicking(true)}>
          <LayoutGrid />
          選擇報表
        </Button>
      </div>

      {report ? (
        // key：換報表時丟掉沒存的調整
        <ReportBody
          key={report.id}
          report={report}
          onSave={save}
          onRemove={() => remove(report.id)}
          onName={setNaming}
        />
      ) : (
        <div className="space-y-3 rounded-xl border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">還沒有報表</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => create("stat")}>新增報表</Button>
            {missingDefaults.length > 0 && (
              <Button variant="outline" onClick={restoreDefaults}>
                恢復預設報表
              </Button>
            )}
          </div>
        </div>
      )}

      {picking && (
        <ReportPickerSheet
          open
          onOpenChange={setPicking}
          entries={reports}
          selectedId={report?.id}
          onSelect={select}
          onCreate={create}
          missingDefaults={missingDefaults.length}
          onRestoreDefaults={restoreDefaults}
        />
      )}
      {naming && (
        <ReportNameSheet
          title={naming.title}
          initialName={naming.name}
          onClose={() => setNaming(undefined)}
          onSubmit={(name) => {
            save({ ...naming.report, name });
            setNaming(undefined);
          }}
        />
      )}
    </div>
  );
}

/** 預設報表的投資帳戶、投資分類篩選要用的資料 */
function useSeedData(): ReportSeedData | undefined {
  const { source } = useLedgerSource();
  const [seed, setSeed] = useState<ReportSeedData>();
  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listAccounts(), source.listCategories()])
      .then(([accounts, categories]) => {
        if (!cancelled) setSeed({ accounts, categories });
      })
      .catch((e: unknown) => console.error("讀取報表資料失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source]);
  return seed;
}

function ReportBody({
  report,
  onSave,
  onRemove,
  onName,
}: {
  report: CustomReport;
  onSave: (report: CustomReport) => void;
  onRemove: () => void;
  onName: (naming: Naming) => void;
}) {
  const [draft, setDraft] = useState(report);
  const [confirming, setConfirming] = useState(false);
  const dirty = JSON.stringify({ ...draft, name: "" }) !== JSON.stringify({ ...report, name: "" });
  // 名稱以儲存的為準：重新命名後草稿裡的舊名稱不能蓋回去
  const current = { ...draft, name: report.name };

  return (
    <>
      {draft.type === "stat" ? (
        <StatReportView report={draft} onChange={setDraft} />
      ) : (
        <CompareReportView report={draft} onChange={setDraft} />
      )}

      <div className="flex flex-wrap justify-center gap-2">
        {dirty && <Button onClick={() => onSave(current)}>儲存變更</Button>}
        <Button
          variant="outline"
          onClick={() =>
            onName({ title: "另存新報表", name: "", report: { ...draft, id: newId() } })
          }
        >
          另存新報表
        </Button>
        <Button
          variant="outline"
          onClick={() => onName({ title: "重新命名", name: report.name, report: current })}
        >
          重新命名
        </Button>
        <Button
          variant="outline"
          className="text-destructive"
          onClick={() => (confirming ? onRemove() : setConfirming(true))}
        >
          {confirming ? "再按一次刪除" : "刪除報表"}
        </Button>
      </div>
    </>
  );
}
