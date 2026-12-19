"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  defaultReports,
  DEFAULT_REPORT_IDS,
  parseCustomReports,
  type CustomReport,
} from "@/project-library/dataTransfer/customReport";
import { LOCAL_STORAGE_KEYS } from "@/project-library/enum/localStorageKeys";
import {
  readCustomReports,
  readStored,
  subscribeStored,
  writeCustomReports as saveAll,
  writeStored,
} from "@/project-library/fetcher/reportStorage";
import type { Account, Category } from "@/project-library/interface/ledger";

function useStored(key: string): string | null {
  return useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => null,
  );
}

export interface ReportSeedData {
  accounts: Account[];
  categories: Category[];
}

/**
 * 報表清單（localStorage）。第一次開報表頁、讀到帳戶與分類後，把預設報表放到清單最前面；
 * 之後它們就跟自訂報表一樣，可以改、刪、另存。
 */
export function useStoredReports(seed: ReportSeedData | undefined) {
  const raw = useStored(LOCAL_STORAGE_KEYS.customReports);
  const seeded = useStored(LOCAL_STORAGE_KEYS.reportsSeeded) === "1";
  const selectedId = useStored(LOCAL_STORAGE_KEYS.selectedReport);
  const reports = useMemo(() => parseCustomReports(raw), [raw]);
  const select = (id: string) => writeStored(LOCAL_STORAGE_KEYS.selectedReport, id);

  useEffect(() => {
    if (seeded || !seed) return;
    const existing = readCustomReports();
    const ids = new Set(existing.map((r) => r.id));
    const defaults = defaultReports(seed.accounts, seed.categories).filter((r) => !ids.has(r.id));
    saveAll([...defaults, ...existing]);
    writeStored(LOCAL_STORAGE_KEYS.reportsSeeded, "1");
  }, [seeded, seed]);

  const ids = new Set(reports.map((r) => r.id));
  const missingDefaults = DEFAULT_REPORT_IDS.filter((id) => !ids.has(id));

  return {
    /** 還沒放預設報表前是 undefined，避免先閃一下空清單 */
    reports: seeded ? reports : undefined,
    selectedId: reports.some((r) => r.id === selectedId) ? selectedId! : reports[0]?.id,
    select,
    /** 新增或覆蓋報表，並切到它 */
    save(report: CustomReport) {
      const exists = reports.some((r) => r.id === report.id);
      saveAll(
        exists ? reports.map((r) => (r.id === report.id ? report : r)) : [...reports, report],
      );
      select(report.id);
    },
    remove(id: string) {
      const rest = reports.filter((r) => r.id !== id);
      saveAll(rest);
      if (rest[0]) select(rest[0].id);
    },
    /** 被刪掉的預設報表 */
    missingDefaults,
    /** 補回被刪掉的預設報表：預設報表照預設順序排在前面，自訂報表維持原順序接在後面 */
    restoreDefaults() {
      if (!seed) return;
      const defaults = defaultReports(seed.accounts, seed.categories);
      const restored = defaults.filter((r) => !ids.has(r.id));
      const defaultIds = new Set<string>(DEFAULT_REPORT_IDS);
      const byId = new Map(reports.map((r) => [r.id, r]));
      const head = defaults.map((d) => byId.get(d.id) ?? d);
      const tail = reports.filter((r) => !defaultIds.has(r.id));
      saveAll([...head, ...tail]);
      if (restored[0]) select(restored[0].id);
    },
  };
}
