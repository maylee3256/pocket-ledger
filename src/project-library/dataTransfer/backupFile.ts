import dayjs from "dayjs";
import { LEDGER_TABLES, type LedgerTableName } from "../fetcher/ledgerSchema";
import type { LedgerBackup } from "../interface/ledger";
import { BackupFormatError, migrateBackup } from "./backupMigration";
import { parseCustomReports, type CustomReport } from "./customReport";
import { assertValidBackup } from "./ledgerIntegrity";

/**
 * 備份檔（D01）的純函式：檔名、序列化、讀檔解析與摘要。
 * 讀檔時先用跟 importAll 相同的規則（migrateBackup → assertValidBackup）整份檢查，
 * 錯誤在「確認覆蓋」之前就顯示，使用者不必走完確認流程才發現檔案不能用。
 */

export const BACKUP_FILE_MIME = "application/json";

/** 各 table 在摘要中的名稱與顯示順序 */
export const BACKUP_TABLE_LABELS: Record<LedgerTableName, string> = {
  accounts: "帳戶",
  categories: "分類",
  transactions: "交易",
  projects: "專案",
  budgets: "預算",
  recurring: "週期交易",
  tags: "標籤",
};

/** 用當地時間，檔案 App 裡依名稱排序就是時間順序 */
export function backupFileName(at: Date | number): string {
  return `pocket-ledger-backup-${dayjs(at).format("YYYYMMDD-HHmm")}.json`;
}

/** 縮排 2 格：檔案稍大，但出問題時能直接用文字編輯器查看 */
export function serializeBackup(
  backup: LedgerBackup & { customReports?: readonly CustomReport[] },
): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

export interface BackupSummary {
  formatVersion: number;
  exportedAt: number;
  counts: Record<LedgerTableName, number>;
}

export function summarizeBackup(backup: LedgerBackup): BackupSummary {
  const counts = Object.fromEntries(
    LEDGER_TABLES.map((table) => [table, backup[table].length]),
  ) as Record<LedgerTableName, number>;
  return { formatVersion: backup.formatVersion, exportedAt: backup.exportedAt, counts };
}

export interface ParsedBackupFile {
  /**
   * JSON.parse 的原始結果，原封不動交給 importAll（它會自己再升級、驗證一次）。
   * 不傳升級後的物件，是為了讓還原只有一條路徑，跟 LedgerSource 的契約一致。
   */
  raw: unknown;
  /** 檔案原本的格式版本（升級前），摘要顯示用 */
  fileFormatVersion: number;
  summary: BackupSummary;
  /** 備份檔裡的自訂報表；舊備份沒有這欄是 undefined，還原時保留目前的報表 */
  customReports?: CustomReport[];
}

/**
 * 解析使用者選的備份檔文字。失敗丟 BackupFormatError 或 LedgerIntegrityError，訊息可直接顯示。
 * 不碰資料庫，所以失敗時原資料一定不變。
 */
export function parseBackupFile(text: string): ParsedBackupFile {
  // 有些編輯器存檔會加 BOM，JSON.parse 不接受
  const trimmed = text.replace(/^﻿/, "").trim();
  if (!trimmed) throw new BackupFormatError("檔案是空的，請確認選的是備份檔");
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    throw new BackupFormatError("檔案不是有效的 JSON，請確認選的是本 App 匯出的備份檔");
  }
  const backup = migrateBackup(raw);
  assertValidBackup(backup);
  const fileFormatVersion = (raw as { formatVersion: number }).formatVersion;
  const reports = (raw as { customReports?: unknown }).customReports;
  const customReports =
    reports === undefined ? undefined : parseCustomReports(JSON.stringify(reports));
  return { raw, fileFormatVersion, summary: summarizeBackup(backup), customReports };
}

/** 「上次備份」的顯示文字；沒有紀錄回「尚未備份」 */
export function formatBackupTime(at: number | null): string {
  if (at == null) return "尚未備份";
  return dayjs(at).format("YYYY/MM/DD HH:mm");
}
