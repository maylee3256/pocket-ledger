import dayjs from "dayjs";
import { createStore } from "zustand/vanilla";
import { addMonths } from "../../dataTransfer/dailyGroups";
import { createZustandContext } from "./createZustandContext";

/** 跨頁共用的 UI 狀態（目前檢視的月份等）。帳目資料之後另建 LedgerDataStore。 */
interface LedgerUIState {
  /** YYYY-MM */
  month: string;
  setMonth: (month: string) => void;
  shiftMonth: (delta: number) => void;
}

export const [LedgerUIStoreProvider, useLedgerUIStore] = createZustandContext(() =>
  createStore<LedgerUIState>()((set) => ({
    month: dayjs().format("YYYY-MM"),
    setMonth: (month) => set({ month }),
    // 跨年（12 月 → 1 月）的規則在 addMonths，有單元測試
    shiftMonth: (delta) => set((s) => ({ month: addMonths(s.month, delta) })),
  })),
);
