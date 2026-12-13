"use client";

import { LayoutGrid } from "lucide-react";
import { useState } from "react";
import { Button } from "@/libs/design-system/components/button";
import { useLedgerUIStore } from "@/project-library/contexts/zustand/LedgerUIStoreContext";
import {
  EMPTY_FILTER,
  type CustomReport,
  type ReportType,
} from "@/project-library/dataTransfer/customReport";
import { newId } from "@/libs/shared-library/newId";
import { CompareReportView } from "./CompareReportView";
import { IncomeTrendSection } from "./IncomeTrendSection";
import { NetWorthTrendSection } from "./NetWorthTrendSection";
import { PeriodCompareSection } from "./PeriodCompareSection";
import { ReportMonthSwitcher } from "./ReportMonthSwitcher";
import { ReportNameSheet } from "./ReportNameSheet";
import { ReportPickerSheet, type ReportEntry } from "./ReportPickerSheet";
import { StatReportView } from "./StatReportView";
import { useStoredReports } from "./useStoredReports";

/** 版面固定、沒有篩選與自訂的比較報表 */
const FIXED_REPORTS: readonly ReportEntry[] = [
  { id: "fixed:two-periods", name: "兩期間比較", type: "compare" },
  { id: "fixed:trend", name: "收支趨勢", type: "compare" },
  { id: "fixed:net-worth", name: "淨資產走勢", type: "compare" },
];

type Naming = { title: string; name: string; report: CustomReport };

/**
 * 報表頁：上方是目前的報表，點右邊的格狀鈕從「統計／比較」清單換報表。
 * 期間與篩選直接在頁面上調整；調整過的內容可以存回自訂報表，或另存成新的。
 */
export function ReportsView() {
  const { reports, selectedId, select, save, remove } = useStoredReports();
  const [picking, setPicking] = useState(false);
  const [naming, setNaming] = useState<Naming>();

  const entries: ReportEntry[] = [...reports, ...FIXED_REPORTS];
  const selected = entries.find((e) => e.id === selectedId) ?? entries[0];
  const report = reports.find((r) => r.id === selected.id);

  function create(type: ReportType) {
    const base = { id: newId(), name: "", filter: EMPTY_FILTER };
    setPicking(false);
    setNaming({
      title: type === "stat" ? "新增統計報表" : "新增比較報表",
      name: "",
      report:
        type === "stat"
          ? { ...base, type, unit: "month" }
          : { ...base, type, unit: "month", kind: "expense", count: 6 },
    });
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate font-semibold">{selected.name}</h2>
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
        <FixedReport id={selected.id} />
      )}

      {picking && (
        <ReportPickerSheet
          open
          onOpenChange={setPicking}
          entries={entries}
          selected={selected}
          onSelect={select}
          onCreate={create}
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
  const builtin = report.id.startsWith("builtin:");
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
        {!builtin && dirty && <Button onClick={() => onSave(current)}>儲存變更</Button>}
        <Button
          variant="outline"
          onClick={() =>
            onName({ title: "另存新報表", name: "", report: { ...draft, id: newId() } })
          }
        >
          另存新報表
        </Button>
        {!builtin && (
          <>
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
          </>
        )}
      </div>
    </>
  );
}

function FixedReport({ id }: { id: string }) {
  const month = useLedgerUIStore((s) => s.month);
  if (id === "fixed:net-worth") return <NetWorthTrendSection />;
  return (
    <>
      <ReportMonthSwitcher />
      {id === "fixed:trend" ? (
        <IncomeTrendSection month={month} />
      ) : (
        <PeriodCompareSection month={month} />
      )}
    </>
  );
}
