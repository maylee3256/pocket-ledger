"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  BUILTIN_REPORTS,
  parseCustomReports,
  type CustomReport,
} from "@/project-library/dataTransfer/customReport";
import { LOCAL_STORAGE_KEYS } from "@/project-library/enum/localStorageKeys";
import {
  readStored,
  subscribeStored,
  writeCustomReports as saveAll,
  writeStored,
} from "@/project-library/fetcher/reportStorage";

function useStored(key: string): string | null {
  return useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => null,
  );
}

export function useStoredReports() {
  const raw = useStored(LOCAL_STORAGE_KEYS.customReports);
  const selectedId = useStored(LOCAL_STORAGE_KEYS.selectedReport);
  const custom = useMemo(() => parseCustomReports(raw), [raw]);
  const select = (id: string) => writeStored(LOCAL_STORAGE_KEYS.selectedReport, id);

  return {
    reports: [...BUILTIN_REPORTS, ...custom],
    selectedId: selectedId ?? BUILTIN_REPORTS[0].id,
    select,
    /** 新增或覆蓋自訂報表，並切到它 */
    save(report: CustomReport) {
      const exists = custom.some((r) => r.id === report.id);
      saveAll(exists ? custom.map((r) => (r.id === report.id ? report : r)) : [...custom, report]);
      select(report.id);
    },
    remove(id: string) {
      saveAll(custom.filter((r) => r.id !== id));
      select(BUILTIN_REPORTS[0].id);
    },
  };
}
