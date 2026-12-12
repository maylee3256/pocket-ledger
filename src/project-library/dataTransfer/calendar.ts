/**
 * 日曆檢視（L03）的規則：月曆格子與每日支出。
 * 格子怎麼排（月初從哪一格開始、月底到哪一週為止、跨年）全在這裡算，畫面只照著畫，
 * 才能用單元測試鎖住「月初月底與跨年顯示正確」。
 *
 * 每週起始日：預設週日（WEEK_STARTS_ON）。台灣印刷月曆、iOS 行事曆（台灣地區預設）都從週日開始，
 * 也跟 dailyGroups 的 WEEKDAYS（日、一…六）同一順序；參數保留週一的選項，之後要做成設定時不必改演算法。
 */
import dayjs from "dayjs";
import type { ISODate } from "../interface/ledger";
import type { DailyGroup, MonthKey } from "./dailyGroups";

/** 0 = 週日、1 = 週一（與 dayjs 的 day() 相同編號） */
export type WeekStartsOn = 0 | 1;

export const WEEK_STARTS_ON: WeekStartsOn = 0;

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"] as const;

/** 星期標題列，依起始日排好，例如週日起始 → 日一二三四五六 */
export function weekdayLabels(weekStartsOn: WeekStartsOn = WEEK_STARTS_ON): string[] {
  return Array.from({ length: 7 }, (_, i) => WEEKDAY_LABELS[(i + weekStartsOn) % 7]);
}

export interface CalendarCell {
  date: ISODate;
  /** 日（1–31） */
  day: number;
  /** false：補齊首週、末週的上月或下月日期，畫面留白不可點 */
  inMonth: boolean;
}

/**
 * 月曆格子：回傳若干週（4–6 週），每週 7 格。
 * 只排到月底那一週為止，不固定補滿 6 週，手機上少一列就少一段捲動；
 * 前後補的是真實的上月／下月日期（跨年時就是前一年 12 月、隔年 1 月），由 inMonth 標示。
 * 用 dayjs 逐日加 1 而不是自己算天數，2 月、閏年、大小月都交給 dayjs。
 */
export function buildMonthGrid(
  month: MonthKey,
  weekStartsOn: WeekStartsOn = WEEK_STARTS_ON,
): CalendarCell[][] {
  const first = dayjs(`${month}-01`);
  const daysInMonth = first.daysInMonth();
  // 月初前面要補幾格：月初是週幾減掉起始日，繞回 0–6
  const leading = (first.day() - weekStartsOn + 7) % 7;
  const total = Math.ceil((leading + daysInMonth) / 7) * 7;
  const start = first.subtract(leading, "day");
  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < total; i++) {
    const d = start.add(i, "day");
    if (i % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1].push({
      date: d.format("YYYY-MM-DD"),
      day: d.date(),
      inMonth: i >= leading && i < leading + daysInMonth,
    });
  }
  return weeks;
}

/**
 * 每日支出（主幣別）：直接用 buildMonthlyLedger 算好的當日小計，
 * 所以外幣用 baseAmount、轉帳與缺匯率的交易不計入，跟列表的日小計一致。
 * 沒有支出的日子不放進 Map（格子不顯示 0）。
 */
export function dailyExpenseByDate(groups: readonly DailyGroup[]): Map<ISODate, number> {
  const map = new Map<ISODate, number>();
  for (const g of groups) if (g.subtotal.expense > 0) map.set(g.date, g.subtotal.expense);
  return map;
}
