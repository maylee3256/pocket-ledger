"use client";

import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  formatProjectPeriod,
  isDateInProjectPeriod,
  selectableProjects,
} from "@/project-library/dataTransfer/projects";
import type { ID, ISODate, Project } from "@/project-library/interface/ledger";

/**
 * 記帳表單的「專案」欄位（X04）。獨立成元件、自己讀專案清單，TransactionForm 只要放一行，
 * 不必多傳一份資料進表單（T13 也在改表單，改動越少越不會衝突）。
 *
 * - 封存的專案不出現；編輯舊交易時 keepId（原本的專案）已封存也照樣列出，表單才選得回原值。
 * - 沒有任何可選專案（多數人不用專案）時整欄不顯示，表單不多一列。
 * - 記帳日期不在專案期間內時仍可選，只提示：補記、行前訂房都是常見情況，擋下反而麻煩。
 */
export function ProjectPicker({
  value,
  date,
  keepId,
  onChange,
}: {
  value: ID | "";
  date: ISODate;
  keepId?: ID;
  onChange: (projectId: ID | "") => void;
}) {
  const id = useId();
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [projects, setProjects] = useState<Project[]>();

  useEffect(() => {
    let cancelled = false;
    source
      .listProjects()
      .then((list) => !cancelled && setProjects(list))
      .catch((e: unknown) => console.error("讀取專案失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  if (!projects) return null;
  const options = selectableProjects(projects, keepId);
  if (options.length === 0) return null;
  const selected = options.find((p) => p.id === value);
  const outOfPeriod = selected && !isDateInProjectPeriod(selected, date);

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        專案
      </label>
      <div className="flex gap-1">
        <select
          id={id}
          value={selected ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          // 16px 以上 iOS Safari 才不會在點選時自動放大
          className="h-10 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        >
          <option value="">不屬於專案</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.archived ? "（已封存）" : ""}
            </option>
          ))}
        </select>
        {selected && (
          <button
            type="button"
            aria-label="清除專案"
            onClick={() => onChange("")}
            className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {outOfPeriod && (
        <p className="text-xs text-muted-foreground">
          記帳日期不在「{selected.name}」的期間（{formatProjectPeriod(selected)}）內，仍可儲存。
        </p>
      )}
    </div>
  );
}
