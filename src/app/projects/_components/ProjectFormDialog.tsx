"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Trash2, X } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { PROJECT_NAME_MAX_LENGTH, validateProject } from "@/project-library/dataTransfer/projects";
import type { ISODate, Project } from "@/project-library/interface/ledger";

/**
 * crypto.randomUUID 只在安全來源（https、localhost）可用；用 http 區網連到開發機測試 iPhone 時沒有，
 * 退回 getRandomValues（不限安全來源）。同 CategoryFormDialog。
 */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * 新增或編輯專案：名稱、起訖日期（皆可選）、封存、刪除。
 * 刪除規則比照分類：有交易只能封存（見 dataTransfer/projects.ts 開頭）。
 */
export function ProjectFormDialog({
  project,
  projects,
  onClose,
}: {
  /** 省略為新增 */
  project?: Project;
  projects: readonly Project[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const [name, setName] = useState(project?.name ?? "");
  const [startDate, setStartDate] = useState<ISODate | "">(project?.startDate ?? "");
  const [endDate, setEndDate] = useState<ISODate | "">(project?.endDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // null：還在查詢；新增時不需要查
  const [txCount, setTxCount] = useState<number | null>(project ? null : 0);

  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    source.countProjectTransactions(project.id).then((n) => !cancelled && setTxCount(n));
    return () => {
      cancelled = true;
    };
  }, [source, project]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      notifyChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const draft: Project = {
        id: project?.id ?? newId(),
        name: name.trim(),
        archived: project?.archived ?? false,
      };
      // 清空的日期不存欄位（比照交易的 time、note），舊資料與新資料長得一樣
      if (startDate) draft.startDate = startDate;
      if (endDate) draft.endDate = endDate;
      validateProject(draft, projects);
      await source.saveProject(draft);
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        // 編輯時不自動聚焦名稱欄，iPhone 才不會一打開就跳出鍵盤蓋住按鈕
        onOpenAutoFocus={(e) => project && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{project ? "編輯專案" : "新增專案"}</DialogTitle>
          <DialogDescription className="sr-only">專案名稱與起訖日期</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={PROJECT_NAME_MAX_LENGTH}
              placeholder="例如：東京旅行、客廳裝修"
              className="h-10 text-base"
              required
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <DateField label="開始日期" value={startDate} onChange={setStartDate} />
            <DateField label="結束日期" value={endDate} onChange={setEndDate} />
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            日期可不填。記帳日期不在期間內時仍可選這個專案，只會提示。
          </p>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            儲存
          </Button>
        </form>

        {project && (
          <div className="space-y-2 border-t pt-4">
            <Button
              variant="outline"
              size="lg"
              className="h-10 w-full"
              disabled={busy}
              onClick={() =>
                run(() => source.saveProject({ ...project, archived: !project.archived }))
              }
            >
              {project.archived ? (
                <>
                  <ArchiveRestore /> 取消封存
                </>
              ) : (
                <>
                  <Archive /> 封存
                </>
              )}
            </Button>
            <p className="text-xs text-muted-foreground">
              {project.archived
                ? "取消封存後會重新出現在記帳選單。"
                : "封存後不會出現在記帳選單；已記的交易與專案頁不受影響。"}
            </p>

            {txCount === null ? null : txCount === 0 ? (
              <Button
                variant="destructive"
                size="lg"
                className="h-10 w-full"
                disabled={busy}
                onClick={() =>
                  confirmDelete
                    ? run(() => source.deleteProject(project.id))
                    : setConfirmDelete(true)
                }
              >
                <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                有 {txCount} 筆交易屬於這個專案，只能封存，不能刪除。
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ISODate | "";
  onChange: (value: ISODate | "") => void;
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex gap-1">
        <Input
          type="date"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 min-w-0 flex-1 text-base"
        />
        {value && (
          <button
            type="button"
            aria-label={`清除${label}`}
            onClick={() => onChange("")}
            className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </span>
    </label>
  );
}
