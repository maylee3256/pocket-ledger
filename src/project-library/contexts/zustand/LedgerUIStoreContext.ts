import dayjs from "dayjs";
import { createStore } from "zustand/vanilla";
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
    shiftMonth: (delta) =>
      set((s) => ({ month: dayjs(`${s.month}-01`).add(delta, "month").format("YYYY-MM") })),
  })),
);
