import { describe, expect, it } from "vitest";
import { LEDGER_BACKUP_FORMAT_VERSION } from "../fetcher/ledgerSchema";
import {
  BackupFormatError,
  LEDGER_BACKUP_MIGRATIONS,
  migrateBackup,
  type BackupMigration,
  type RawBackup,
} from "./backupMigration";
import backupV1 from "./fixtures/ledgerBackup.v1.json";
import { assertValidBackup, LedgerIntegrityError } from "./ledgerIntegrity";

/** 每一版格式各留一份 fixture；新增版本時在這裡補一行 */
const FIXTURES: Record<number, unknown> = { 1: backupV1 };

const emptyV1 = (): RawBackup => ({
  formatVersion: 1,
  exportedAt: 0,
  accounts: [],
  categories: [],
  transactions: [],
  projects: [],
  budgets: [],
  recurring: [],
});

describe("正式升級鏈", () => {
  it("從 v1 到目前版本，每一步都有升級函式且依序排列", () => {
    expect(LEDGER_BACKUP_MIGRATIONS.map((m) => m.from)).toEqual(
      Array.from({ length: LEDGER_BACKUP_FORMAT_VERSION - 1 }, (_, i) => i + 1),
    );
  });

  it("每一版都有 fixture", () => {
    for (let v = 1; v <= LEDGER_BACKUP_FORMAT_VERSION; v++) {
      expect(FIXTURES[v], `缺少 fixtures/ledgerBackup.v${v}.json`).toBeDefined();
    }
  });

  it.each(Object.entries(FIXTURES))("v%s 的 fixture 能升到目前版本並通過驗證", (_, fixture) => {
    const migrated = migrateBackup(fixture);
    expect(migrated.formatVersion).toBe(LEDGER_BACKUP_FORMAT_VERSION);
    expect(() => assertValidBackup(migrated)).not.toThrow();
  });

  it("目前版本的備份原樣通過", () => {
    expect(migrateBackup(backupV1)).toEqual(backupV1);
  });
});

describe("版本檢查", () => {
  it("比目前新的版本拒絕，訊息提示更新 App", () => {
    const future = { ...emptyV1(), formatVersion: LEDGER_BACKUP_FORMAT_VERSION + 1 };
    expect(() => migrateBackup(future)).toThrow(BackupFormatError);
    expect(() => migrateBackup(future)).toThrow(/較新版本.*請先更新 App/);
  });

  it("缺少 formatVersion 拒絕", () => {
    const noVersion = emptyV1();
    delete noVersion.formatVersion;
    expect(() => migrateBackup(noVersion)).toThrow(/缺少 formatVersion/);
  });

  it.each([0, -1, 1.5, "1", null, Number.NaN])("不合法的 formatVersion（%s）拒絕", (bad) => {
    expect(() => migrateBackup({ ...emptyV1(), formatVersion: bad })).toThrow(/不合法/);
  });

  it.each([[null], ["backup"], [42], [[]]])("不是物件（%j）拒絕", (bad) => {
    expect(() => migrateBackup(bad)).toThrow(BackupFormatError);
  });

  it("缺少 table 或 table 不是陣列時拒絕", () => {
    const missing = emptyV1();
    delete missing.recurring;
    expect(() => migrateBackup(missing)).toThrow(/recurring 不是陣列/);
    expect(() => migrateBackup({ ...emptyV1(), accounts: {} })).toThrow(/accounts 不是陣列/);
  });

  it("BackupFormatError 是 LedgerIntegrityError，呼叫端可一起處理", () => {
    expect(new BackupFormatError("x")).toBeInstanceOf(LedgerIntegrityError);
  });
});

describe("升級鏈（測試專用的模擬版本）", () => {
  // 模擬未來的欄位調整：v2 把交易的 note 改名為 memo，v3 幫帳戶補 color 預設值
  const v1ToV2: BackupMigration = {
    from: 1,
    migrate: (backup) => ({
      ...backup,
      transactions: (backup.transactions as Record<string, unknown>[]).map(({ note, ...rest }) =>
        note === undefined ? rest : { ...rest, memo: note },
      ),
    }),
  };
  const v2ToV3: BackupMigration = {
    from: 2,
    migrate: (backup) => ({
      ...backup,
      accounts: (backup.accounts as Record<string, unknown>[]).map((a) => ({
        color: "gray",
        ...a,
      })),
    }),
  };

  it("v1 fixture 經過 v1 → v2 調整欄位", () => {
    const migrated = migrateBackup(backupV1, { migrations: [v1ToV2], currentVersion: 2 });
    expect(migrated.formatVersion).toBe(2);
    const t1 = migrated.transactions.find((t) => t.id === "t1") as unknown as RawBackup;
    expect(t1.memo).toBe("便當");
    expect(t1).not.toHaveProperty("note");
    // 沒有 note 的交易不會多出 memo
    expect(migrated.transactions.find((t) => t.id === "t2")).not.toHaveProperty("memo");
  });

  it("多步依序執行；中間版本的備份只跑剩下的步驟", () => {
    const order: number[] = [];
    const track = (m: BackupMigration): BackupMigration => ({
      from: m.from,
      migrate: (b) => {
        order.push(m.from);
        return m.migrate(b);
      },
    });
    // 故意倒序傳入：runner 依 from 找步驟，不依陣列順序
    const options = { migrations: [track(v2ToV3), track(v1ToV2)], currentVersion: 3 };

    const fromV1 = migrateBackup(backupV1, options);
    expect(order).toEqual([1, 2]);
    expect(fromV1.formatVersion).toBe(3);
    expect(fromV1.accounts.every((a) => (a as unknown as RawBackup).color === "gray")).toBe(true);

    order.length = 0;
    migrateBackup({ ...emptyV1(), formatVersion: 2 }, options);
    expect(order).toEqual([2]);
  });

  it("升級不改動輸入物件", () => {
    const input = structuredClone(backupV1);
    const snapshot = structuredClone(input);
    // 故意寫一個會改輸入的升級函式，runner 先複製所以呼叫端不受影響
    const mutating: BackupMigration = {
      from: 1,
      migrate: (b) => {
        (b.transactions as RawBackup[]).length = 0;
        return b;
      },
    };
    migrateBackup(input, { migrations: [mutating], currentVersion: 2 });
    migrateBackup(input, { migrations: [v1ToV2], currentVersion: 2 });
    expect(input).toEqual(snapshot);
  });

  it("升級函式本身是純函式", () => {
    const input = structuredClone(backupV1) as RawBackup;
    const snapshot = structuredClone(input);
    v1ToV2.migrate(input);
    v2ToV3.migrate(input);
    expect(input).toEqual(snapshot);
  });

  it("缺少中間步驟時拒絕", () => {
    expect(() => migrateBackup(backupV1, { migrations: [v2ToV3], currentVersion: 3 })).toThrow(
      /缺少 v1 → v2/,
    );
  });
});
