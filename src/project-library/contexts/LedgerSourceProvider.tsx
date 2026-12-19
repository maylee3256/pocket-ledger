"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { appConfig } from "../config/appConfig";
import { createDexieSource } from "../fetcher/dexieSource";
import { todayISO } from "../dataTransfer/transactions";
import { ensureDefaultLedgerData } from "../fetcher/ensureDefaultLedgerData";
import type { LedgerSource } from "../fetcher/LedgerSource";
import { runDueAutopay } from "../fetcher/runDueAutopay";
import { runDueRecurring } from "../fetcher/runDueRecurring";

/**
 * 全 App 共用的帳務資料來源。畫面一律透過 useLedgerSource() 取得，不直接 import dexieSource，
 * 測試或 Storybook 可用 <LedgerSourceProvider source={createMemorySource()}> 換成記憶體版。
 *
 * 寫入後呼叫 notifyChanged()，用 useLedgerRevision() 的元件會重新查詢；
 * 這樣不同頁面（帳戶、分類、明細）不必共用一個大型資料 store 也能保持一致。
 */
interface LedgerSourceContextValue {
  source: LedgerSource;
  notifyChanged: () => void;
  subscribe: (listener: () => void) => () => void;
  getRevision: () => number;
}

const LedgerSourceContext = createContext<LedgerSourceContextValue | null>(null);

function createContextValue(source: LedgerSource): LedgerSourceContextValue {
  let revision = 0;
  const listeners = new Set<() => void>();
  return {
    source,
    notifyChanged: () => {
      revision += 1;
      listeners.forEach((l) => l());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getRevision: () => revision,
  };
}

export function LedgerSourceProvider({
  children,
  source,
}: {
  children: ReactNode;
  /** 省略時用 Dexie；Dexie 第一次查詢才開資料庫，靜態輸出階段建立物件不會碰到 IndexedDB */
  source?: LedgerSource;
}) {
  const [value] = useState(() => createContextValue(source ?? createDexieSource()));

  // 第一次開啟（或資料庫被清空）時建立預設分類與「現金」帳戶（F04）。
  // 放在 effect 裡：只在瀏覽器執行，靜態輸出階段不會碰到 IndexedDB。
  //
  // X01：接著補產生到今天為止的週期交易。iOS 主畫面 App 常常整天停在背景、隔天直接回到前景
  // 而不重新載入，所以回到前景（visibilitychange）時也補一次；不重複由 runRecurringRules 保證。
  // 週期交易補完再跑信用卡自動扣繳（週期產生的刷卡消費要先算進帳單），不重複由 runCardAutopay 保證。
  useEffect(() => {
    let active = true;
    const runRecurring = () =>
      runDueRecurring(value.source, {
        today: todayISO(),
        primaryCurrency: appConfig.defaultCurrency,
      })
        .then(({ created }) => {
          if (created > 0 && active) value.notifyChanged();
        })
        .catch((error: unknown) => {
          console.error("補產生週期交易失敗", error);
        })
        .then(() => runDueAutopay(value.source, { today: todayISO() }))
        .then(({ created }) => {
          if (created > 0 && active) value.notifyChanged();
        })
        .catch((error: unknown) => {
          console.error("信用卡自動扣繳失敗", error);
        });
    ensureDefaultLedgerData(value.source, appConfig.defaultCurrency)
      .then((created) => {
        if (created && active) value.notifyChanged();
      })
      .catch((error: unknown) => {
        console.error("建立預設資料失敗", error);
      })
      .then(runRecurring);
    const onVisible = () => {
      if (document.visibilityState === "visible") void runRecurring();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [value]);

  return <LedgerSourceContext.Provider value={value}>{children}</LedgerSourceContext.Provider>;
}

function useLedgerSourceContext(): LedgerSourceContextValue {
  const ctx = useContext(LedgerSourceContext);
  if (!ctx) throw new Error("useLedgerSource 必須在 LedgerSourceProvider 內使用");
  return ctx;
}

/** 取得資料來源與「資料已變更」通知函式 */
export function useLedgerSource(): Pick<LedgerSourceContextValue, "source" | "notifyChanged"> {
  const { source, notifyChanged } = useLedgerSourceContext();
  return { source, notifyChanged };
}

/** 資料變更計數；放進 effect 的依賴陣列，別處寫入後就會重新查詢 */
export function useLedgerRevision(): number {
  const { subscribe, getRevision } = useLedgerSourceContext();
  return useSyncExternalStore(subscribe, getRevision, () => 0);
}
