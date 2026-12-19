/**
 * D04：匯入其他記帳 App（欄位：帳戶,幣種,記錄類型,主類別,子類別,金額,手續費,折扣,名稱,商家,日期,時間,專案,描述,標籤,對象）
 * 匯出的 CSV。程式裡用 moze 稱呼這種格式；畫面上不寫它的名稱（docs/plan.md「不能做」）。
 *
 * 檔案格式（2026-12 實際匯出檔確認）：
 * - UTF-8 BOM、逗號分隔；金額帶正負號（支出、轉出為負，收入、轉入為正），外幣可有小數（HKD -503.75）。
 * - 日期 YYYY/MM/DD、時間 HH:mm；「初始金額」列沒有日期。
 * - 幣種是「這一列」的幣別，不是帳戶的：同一個帳戶名稱可能出現好幾種幣別（例如台幣卡刷了港幣），
 *   檔案裡沒有匯率或換算後金額，要併進台幣帳戶得靠匯入畫面填的匯率。
 * - 轉帳拆成「轉出」「轉入」兩列，日期與時間相同，但不一定相鄰、同一分鐘可能有好幾組（信用卡自動扣繳）。
 * - 手續費為負數、跟金額分開列（轉帳的手續費多半在轉出列，也可能在轉入列）；轉入金額不含手續費。
 * - 應收款項：負數＝我代墊或借出（錢從帳戶出去），正數＝對方還我；應付款項：正數＝我借入，負數＝我還款。
 * - 各帳戶的最後餘額 = 該帳戶（同幣別）所有列的 金額 + 手續費 + 折扣 加總（含初始金額）。
 *
 * 對應規則（為什麼這樣做寫在各段）：
 * - 帳戶：每個「帳戶 × 幣種」一個帳戶。帳戶名稱只有一種幣別時沿用名稱；有多種時，主要幣別
 *   （該名稱第一筆初始金額的幣別）用原名，其他加上幣別，例如「錢包 HKD」。這樣每個帳戶的餘額
 *   都能跟原 App 逐一對上。已有同名同幣別的帳戶就沿用，初始餘額不動。
 *   類型用名稱與「信用卡繳款」的轉入方猜，之後可在帳戶頁改。
 * - 外幣列換算回原帳戶：主要幣別是主幣別的帳戶，某個外幣「沒有自己的初始金額列」（台幣卡刷港幣、
 *   台幣帳戶記了一筆韓元）時，原 App 其實沒有這個外幣帳戶，另建「卡名 HKD」只會留下對不掉的負餘額。
 *   所以有填該幣別匯率時，金額用匯率換算成主幣別、每筆交易只四捨五入一次（收支用淨額換算），
 *   記在原帳戶上，備註開頭寫原始金額與匯率（例如「₩7,400 × 0.0225」），應收應付的往來對象也跟著用主幣別。
 *   有自己初始金額列的（錢包 HKD）是真的外幣帳戶，照舊另建。沒填匯率就維持另建外幣帳戶，摘要提醒可以併回。
 *   主要幣別不是主幣別的帳戶（例如日幣帳戶記了港幣）不換算：匯率都是「對主幣別」，不做交叉換算。
 * - 初始金額 → 新建帳戶的初始餘額。
 * - 支出、收入、紅利回饋 → 收支：金額 + 手續費 + 折扣 的淨額，負的是支出、正的是收入；
 *   分類照搬主類別 › 子類別（自動建立兩層），所以紅利回饋會有同名分類，報表上看得出來。
 * - 餘額調整 → 隱藏的「餘額調整」帳戶（type "adjustment"，每個幣別一個）與該帳戶之間的轉帳：
 *   調整不是實際收支（真實檔一筆就有兩百多萬），記成收入會把當月報表灌爆；改成初始餘額又會讓調整日之前的
 *   歷史餘額錯。轉帳兩者都避開，該帳戶餘額照樣跟原 App 對上；餘額調整帳戶不列在帳戶頁、不計入淨資產。
 * - 轉出＋轉入 → 一筆轉帳（跨幣別存 toAmount）；手續費另記一筆支出（同 T03，轉入方的手續費記在轉入帳戶）。
 *   主類別／子類別（信用卡繳款、提款、兌換…）沒有對應的轉帳分類，放進備註開頭。
 * - 應收款項、應付款項 → X03：帳戶 ⇄ 往來對象的轉帳。對象欄是具體名稱時同名對象合併計算；
 *   空白或「不限定對象」時，應收與應付分成「未指定（應收）」「未指定（應付）」兩個對象，兩邊總額才看得出來。
 * - 專案 → X04 專案（依名稱比對，沒有就建立）。
 * - 標籤（"#a;#b"）→ T06 標籤（去掉 #、依名稱不分大小寫比對，沒有就建立）。手續費支出不貼標籤（同 T03 表單）。
 * - 名稱、商家、描述沒有對應欄位，依序併進備註。
 * - 外幣收支：匯入時可給各幣別一個匯率（1 外幣 = ? 主幣別），外幣帳戶的收支存成 rate／baseAmount
 *   （同 T13 記帳），沒有自己初始金額列的外幣列則換算回原帳戶（見上）；沒給就不換算，報表標示缺匯率，之後可逐筆補。
 * - 避免重複匯入：每列內容算一個指紋存在 Transaction.importKey；再匯入同一份或之後更新的匯出檔時，
 *   已匯入過的列會略過（帳戶、分類、專案依名稱沿用，不會重建）。
 */
import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  CurrencyCode,
  ID,
  ISODate,
  Project,
  Tag,
  TimeOfDay,
  Transaction,
} from "../interface/ledger";
import type { LedgerImportRecords } from "../fetcher/LedgerSource";
import { isDebtAccount, isRegularAccount, nextSortOrder as nextAccountSortOrder } from "./accounts";
import { accountBalances } from "./balance";
import {
  isContainerCategory,
  nextSortOrder as nextCategorySortOrder,
  planOtherChild,
} from "./categories";
import { suggestCategoryIcon } from "./categoryIconSuggestion";
import { convertAmount, normalizeRateInput } from "./currency";
import { parseCsv } from "./csv";
import { newCounterparty, normalizeCounterpartyName } from "./debts";
import { isValidTimeOfDay } from "./ledgerIntegrity";
import { formatAmount, minorDigits } from "./money";
import { resolveTagNames } from "./tags";
import { defaultFeeCategoryId, isValidISODate, todayISO, TRANSFER_FEE_NOTE } from "./transactions";

export const MOZE_COLUMNS = [
  "帳戶",
  "幣種",
  "記錄類型",
  "主類別",
  "子類別",
  "金額",
  "手續費",
  "折扣",
  "名稱",
  "商家",
  "日期",
  "時間",
  "專案",
  "描述",
  "標籤",
  "對象",
] as const;

export type MozeColumn = (typeof MOZE_COLUMNS)[number];

/** 缺了就無法匯入的欄位；其他欄位缺少時當作空白 */
const REQUIRED_COLUMNS: readonly MozeColumn[] = ["帳戶", "幣種", "記錄類型", "金額", "日期"];

export const MOZE_RECORD_TYPES = [
  "初始金額",
  "支出",
  "收入",
  "轉出",
  "轉入",
  "應收款項",
  "應付款項",
  "紅利回饋",
  "餘額調整",
] as const;

export type MozeRecordType = (typeof MOZE_RECORD_TYPES)[number];

export interface MozeRow {
  /** 檔案中的行號（標題列是第 1 行），給錯誤訊息用 */
  line: number;
  fields: Record<MozeColumn, string>;
}

/** 檔案格式不對（不是這種 CSV），訊息直接給使用者看 */
export class MozeImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MozeImportError";
  }
}

/** CSV 文字 → 資料列。標題列欄位順序不拘；全空白的列略過 */
export function parseMozeCsv(text: string): MozeRow[] {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (e) {
    throw new MozeImportError(e instanceof Error ? e.message : String(e));
  }
  const header = (table[0] ?? []).map((h) => h.trim());
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw new MozeImportError(
      `找不到欄位：${missing.join("、")}。請確認是含「帳戶、幣種、記錄類型、金額、日期」等欄位的匯出檔。`,
    );
  }
  const index = new Map(MOZE_COLUMNS.map((c) => [c, header.indexOf(c)]));
  const rows: MozeRow[] = [];
  table.slice(1).forEach((cells, i) => {
    if (cells.every((c) => c.trim() === "")) return;
    const fields = Object.fromEntries(
      MOZE_COLUMNS.map((c) => {
        const at = index.get(c)!;
        return [c, at < 0 ? "" : (cells[at] ?? "").trim()];
      }),
    ) as Record<MozeColumn, string>;
    rows.push({ line: i + 2, fields });
  });
  return rows;
}

// ---- 欄位轉換 ----

/**
 * 帶正負號的十進位字串 → 整數最小單位；空白視為 0。小數位數超過幣別時四捨五入（0.5 遠離 0），
 * rounded 為 true 讓呼叫端提示。格式不對回 null。
 */
export function parseMozeAmount(
  value: string,
  currency: CurrencyCode,
): { amount: number; rounded: boolean } | null {
  const cleaned = value.replace(/[,\s]/g, "");
  if (cleaned === "") return { amount: 0, rounded: false };
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!match || (match[2] === "" && !match[3])) return null;
  const [, sign, int, frac = ""] = match;
  const digits = minorDigits(currency);
  let units = BigInt((int || "0") + frac.slice(0, digits).padEnd(digits, "0"));
  const rest = frac.slice(digits);
  const rounded = /[1-9]/.test(rest);
  if (rest !== "" && Number(rest[0]) >= 5) units += 1n;
  const amount = Number(sign === "-" ? -units : units);
  if (!Number.isSafeInteger(amount)) return null;
  return { amount, rounded };
}

/** "2023/1/5"、"2023-01-05" → "2023-01-05"；不合法回 null */
export function parseMozeDate(value: string): ISODate | null {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return isValidISODate(iso) ? iso : null;
}

/** "9:05"、"09:05"、"09:05:30" → "09:05"；空白回 undefined；不合法回 null */
export function parseMozeTime(value: string): TimeOfDay | undefined | null {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!m) return null;
  const time = `${m[1].padStart(2, "0")}:${m[2]}`;
  return isValidTimeOfDay(time) ? time : null;
}

/** 字串指紋（cyrb53），給 importKey 用；不需要密碼學強度，只要同內容同結果、不同內容幾乎不撞 */
function fingerprint(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * 每列的匯入指紋："moze:<內容指紋>#<同內容第幾列>"。完全相同的兩列（同一分鐘記了兩筆一樣的）
 * 靠序號區分；之後的匯出檔前面多了新資料也不影響，因為序號只在「內容相同」的列之間計算。
 */
export function mozeRowKeys(rows: readonly MozeRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const hash = fingerprint(MOZE_COLUMNS.map((c) => row.fields[c]).join("\u001f"));
    const n = seen.get(hash) ?? 0;
    seen.set(hash, n + 1);
    return `moze:${hash}#${n}`;
  });
}

// ---- 轉帳配對 ----

export interface MozeTransferPair {
  out: number;
  in: number;
}

/**
 * 轉出與轉入配對（回傳列的索引）。同一個日期＋時間為一組，組內每筆轉出依序找轉入：
 * 1. 主類別、子類別、名稱相同，且同幣別同金額；2. 類別名稱相同、不同幣別（換匯）；
 * 3. 同幣別同金額；4. 類別名稱相同。找不到的列放進 unpaired。
 * 實際檔案 408 組全部配對成功，且同幣別的兩邊金額都相同。
 */
export function pairMozeTransfers(rows: readonly MozeRow[]): {
  pairs: MozeTransferPair[];
  unpaired: number[];
} {
  const groups = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const type = row.fields.記錄類型;
    if (type !== "轉出" && type !== "轉入") return;
    const key = `${row.fields.日期} ${row.fields.時間}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = []));
    group.push(i);
  });

  const pairs: MozeTransferPair[] = [];
  const unpaired: number[] = [];
  const label = (r: MozeRow) => `${r.fields.主類別}\u001f${r.fields.子類別}\u001f${r.fields.名稱}`;
  const abs = (r: MozeRow) => r.fields.金額.replace(/^[+-]/, "");
  for (const indexes of groups.values()) {
    const outs = indexes.filter((i) => rows[i].fields.記錄類型 === "轉出");
    const ins = indexes.filter((i) => rows[i].fields.記錄類型 === "轉入");
    const used = new Set<number>();
    for (const o of outs) {
      const ro = rows[o];
      const tests: ((ri: MozeRow) => boolean)[] = [
        (ri) => label(ri) === label(ro) && ri.fields.幣種 === ro.fields.幣種 && abs(ri) === abs(ro),
        (ri) => label(ri) === label(ro) && ri.fields.幣種 !== ro.fields.幣種,
        (ri) => ri.fields.幣種 === ro.fields.幣種 && abs(ri) === abs(ro),
        (ri) => label(ri) === label(ro),
      ];
      let match: number | undefined;
      for (const test of tests) {
        match = ins.find((i) => !used.has(i) && test(rows[i]));
        if (match !== undefined) break;
      }
      if (match === undefined) unpaired.push(o);
      else {
        used.add(match);
        pairs.push({ out: o, in: match });
      }
    }
    unpaired.push(...ins.filter((i) => !used.has(i)));
  }
  return { pairs, unpaired: unpaired.sort((a, b) => a - b) };
}

// ---- 匯率建議 ----

/**
 * 從檔案裡「主幣別 ⇄ 外幣」的換匯轉帳推算各外幣的匯率（1 外幣 = ? 主幣別，6 位小數），取日期最新的一組。
 * 給匯入畫面當預設值；使用者可改或清空。
 */
export function suggestMozeRates(
  rows: readonly MozeRow[],
  primaryCurrency: CurrencyCode,
): Map<CurrencyCode, string> {
  const latest = new Map<CurrencyCode, { date: string; rate: string }>();
  for (const { out, in: inn } of pairMozeTransfers(rows).pairs) {
    const a = rows[out].fields;
    const b = rows[inn].fields;
    if (a.幣種 === b.幣種) continue;
    const [primary, foreign] =
      a.幣種 === primaryCurrency ? [a, b] : b.幣種 === primaryCurrency ? [b, a] : [];
    if (!primary || !foreign) continue;
    const p = parseMozeAmount(primary.金額, primary.幣種)?.amount;
    const f = parseMozeAmount(foreign.金額, foreign.幣種)?.amount;
    if (!p || !f) continue;
    // rate = |p| / 10^pd ÷ (|f| / 10^fd)，取 6 位小數四捨五入，全程 BigInt
    const num = BigInt(Math.abs(p)) * 10n ** BigInt(minorDigits(foreign.幣種)) * 1_000_000n;
    const den = BigInt(Math.abs(f)) * 10n ** BigInt(minorDigits(primary.幣種));
    const scaled = (2n * num + den) / (2n * den);
    const text = scaled.toString().padStart(7, "0");
    const rate = normalizeRateInput(`${text.slice(0, -6)}.${text.slice(-6)}`);
    if (!rate) continue;
    const date = primary.日期;
    const prev = latest.get(foreign.幣種);
    if (!prev || date >= prev.date) latest.set(foreign.幣種, { date, rate });
  }
  return new Map([...latest].map(([c, v]) => [c, v.rate]));
}

// ---- 匯入計畫 ----

export interface MozeImportExisting {
  accounts: readonly Account[];
  categories: readonly Category[];
  projects: readonly Project[];
  transactions: readonly Pick<Transaction, "importKey">[];
  /** T06：省略視為沒有標籤 */
  tags?: readonly Tag[];
}

export interface MozeImportOptions {
  primaryCurrency: CurrencyCode;
  newId: () => ID;
  /** createdAt／updatedAt 的基準；第 i 筆用 now + i，同一分鐘的交易才會照檔案順序排 */
  now: number;
  /**
   * 外幣 → 匯率（1 外幣 = ? 主幣別）。有給的幣別：主幣別帳戶裡沒有自己初始金額列的外幣列換算回原帳戶；
   * 外幣帳戶的收支存 rate／baseAmount，新外幣帳戶也設估值匯率
   */
  rates?: ReadonlyMap<CurrencyCode, string>;
}

export interface MozeBalanceCheck {
  account: Account;
  /** 依原 App 的算法（該帳戶所有列 金額 + 手續費 + 折扣，含初始金額）算出的最後餘額 */
  expected: number;
  /** 匯入後本 App 算出的餘額 */
  actual: number;
}

export interface MozeImportSummary {
  rowCount: number;
  /** 各記錄類型的列數，依 MOZE_RECORD_TYPES 順序；不認得的類型排在後面 */
  rowsByType: { type: string; count: number }[];
  newAccounts: Account[];
  newCounterparties: Account[];
  newCategories: Category[];
  newProjects: Project[];
  /** T06：將新建的標籤 */
  newTags: Tag[];
  /** 將新增的交易筆數 */
  transactionCounts: {
    expense: number;
    income: number;
    transfer: number;
    debt: number;
    fee: number;
    /** 餘額調整（記成跟餘額調整帳戶之間的轉帳） */
    adjustment: number;
  };
  /** 新建的餘額調整帳戶（隱藏、不計入淨資產；不在 newAccounts 裡） */
  adjustmentAccounts: Account[];
  /** 依匯率換算回原帳戶的外幣列，依幣別 */
  convertedRows: { currency: CurrencyCode; rate: string; count: number }[];
  /** 已匯入過、這次略過的列數 */
  duplicateRowCount: number;
  /** 沒有匯入的列與原因（金額為 0、日期不對、不認得的類型…） */
  skippedRows: { line: number; reason: string }[];
  warnings: string[];
}

export interface MozeImportPlan {
  records: LedgerImportRecords;
  summary: MozeImportSummary;
  /** 新建帳戶與對象的最後餘額對照（完成條件：跟原 App 相同） */
  balanceChecks: MozeBalanceCheck[];
}

const UNSPECIFIED_COUNTERPARTIES = new Set(["", "不限定對象"]);
const CREDIT_PAYMENT = "信用卡繳款";
const TRANSFER_LABEL = "轉帳";

function guessAccountType(name: string, receivesCardPayment: boolean): AccountType {
  if (receivesCardPayment || /信用卡|聯名卡/.test(name)) return "credit";
  if (/八達通|Suica|PASMO|悠遊|一卡通|街口|儲值|icash|Pay/i.test(name)) return "e-wallet";
  if (/錢包|現金/.test(name)) return "cash";
  if (/證券|投資|股票/.test(name)) return "investment";
  return "bank";
}

/**
 * 應收應付的對象名稱：具體名稱照用（同名合併計算）；空白或「不限定對象」時依記錄類型分成兩個，
 * 應收與應付的總額才不會互相抵掉。
 */
function counterpartyName(row: MozeRow): string {
  const raw = normalizeCounterpartyName(row.fields.對象);
  if (!UNSPECIFIED_COUNTERPARTIES.has(raw)) return raw;
  return row.fields.記錄類型 === "應收款項" ? "未指定（應收）" : "未指定（應付）";
}

/** 標籤欄 "#a;#b" → ["#a", "#b"]（# 由 tags.ts 的 normalizeTagName 去掉） */
function splitTags(tags: string): string[] {
  return tags
    .split(/[;；]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** 備註：前綴 + 名稱（跟分類同名時略過）+ 商家 + 描述，以「・」連接；全空回 undefined */
function composeNote(prefix: readonly string[], row: MozeRow): string | undefined {
  const f = row.fields;
  const name = f.名稱 === f.主類別 || f.名稱 === f.子類別 ? "" : f.名稱;
  const parts = [...prefix, name, f.商家, f.描述].filter(Boolean);
  const unique = [...new Set(parts)];
  return unique.length > 0 ? unique.join("・") : undefined;
}

/** 轉帳的類別說明：主類別、子類別中不是「轉帳」的部分，例如「信用卡繳款」「提款」 */
function transferLabel(row: MozeRow): string[] {
  return [...new Set([row.fields.主類別, row.fields.子類別])].filter(
    (s) => s && s !== TRANSFER_LABEL,
  );
}

/** 整數最小單位 → 檔案格式的十進位字串（帶負號、不含千分位），給換算後的列重新填回欄位 */
function minorToDecimal(amount: number, currency: CurrencyCode): string {
  const digits = minorDigits(currency);
  const sign = amount < 0 ? "-" : "";
  const text = String(Math.abs(amount)).padStart(digits + 1, "0");
  return digits === 0
    ? `${sign}${text}`
    : `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** 換算備註：「₩7,400 × 0.0225」（原始金額取絕對值；zh-TW 的韓元符號是全形，換成常見的 ₩） */
function conversionLabel(amount: number, currency: CurrencyCode, rate: string): string {
  return `${formatAmount(Math.abs(amount), currency).replace("￦", "₩")} × ${rate}`;
}

/** 用淨額（金額 + 手續費 + 折扣）記一筆收支的記錄類型 */
const NET_TYPES = new Set(["支出", "收入", "紅利回饋", "餘額調整"]);
const ADJUSTMENT_TYPE = "餘額調整";

/**
 * 依檔案內容與現有資料算出要新增的資料與摘要，不寫入任何東西（畫面先顯示摘要、確認後才
 * 呼叫 LedgerSource.importRecords）。規則見檔頭。
 */
export function planMozeImport(
  sourceRows: readonly MozeRow[],
  existing: MozeImportExisting,
  options: MozeImportOptions,
): MozeImportPlan {
  const { primaryCurrency, newId, now } = options;
  const importDate = todayISO(new Date(now));
  const rates = new Map<CurrencyCode, string>();
  for (const [c, r] of options.rates ?? []) {
    const normalized = normalizeRateInput(r);
    if (normalized && c !== primaryCurrency) rates.set(c, normalized);
  }

  const warnings: string[] = [];
  const skippedRows: { line: number; reason: string }[] = [];
  const skip = (row: MozeRow, reason: string) => skippedRows.push({ line: row.line, reason });

  // ---- 帳戶 ----
  const allAccounts: Account[] = [...existing.accounts];
  const newAccounts: Account[] = [];
  const newCounterparties: Account[] = [];
  let accountSortOrder = nextAccountSortOrder(existing.accounts);

  const keyOf = (name: string, currency: CurrencyCode) => `${name}\u001f${currency}`;
  /** 名稱 → 主要幣別（第一筆初始金額的幣別，沒有就是第一次出現的幣別） */
  const mainCurrency = new Map<string, CurrencyCode>();
  /** 有初始金額列的「帳戶 × 幣種」：這些是原 App 裡真的存在的帳戶 */
  const hasInitialRow = new Set<string>();
  for (const row of sourceRows) {
    const { 帳戶: name, 幣種: currency, 記錄類型: type } = row.fields;
    if (type !== "初始金額") continue;
    hasInitialRow.add(keyOf(name, currency));
    if (!mainCurrency.has(name)) mainCurrency.set(name, currency);
  }
  for (const row of sourceRows) {
    if (!mainCurrency.has(row.fields.帳戶)) mainCurrency.set(row.fields.帳戶, row.fields.幣種);
  }

  // ---- 外幣列換算回原帳戶（規則見檔頭）----
  // 配對用原始列：換算後的金額跟另一邊對不上，而且同一份檔案不論填什麼匯率都該配成一樣
  const { pairs, unpaired } = pairMozeTransfers(sourceRows);
  const unpairedSet = new Set(unpaired);
  /** 沒有自己初始金額列、但沒填匯率而另建帳戶的「帳戶 × 幣種」，摘要提醒可以併回 */
  const separateForeign = new Set<string>();
  const conversionNotes = new Map<number, string>();
  const convertedCounts = new Map<CurrencyCode, number>();
  const rows: MozeRow[] = sourceRows.map((row, index) => {
    const { 帳戶: name, 幣種: from } = row.fields;
    const to = mainCurrency.get(name)!;
    const key = keyOf(name, from);
    if (from === to || to !== primaryCurrency || hasInitialRow.has(key)) return row;
    const rate = rates.get(from);
    if (!rate) {
      separateForeign.add(key);
      return row;
    }
    const amount = parseMozeAmount(row.fields.金額, from);
    const fee = parseMozeAmount(row.fields.手續費, from);
    const discount = parseMozeAmount(row.fields.折扣, from);
    // 金額無法辨識的列照原樣交給後面，由後面記成略過
    if (!amount || !fee || !discount) return row;
    const convert = (v: number) => minorToDecimal(convertAmount(v, from, rate, to)!, to);
    // 收支只記一筆淨額，換算一次；轉帳、應收應付的手續費另記一筆，各欄各自換算
    const net = NET_TYPES.has(row.fields.記錄類型) || unpairedSet.has(index);
    const original = net ? amount.amount + fee.amount + discount.amount : amount.amount;
    conversionNotes.set(index, conversionLabel(original, from, rate));
    convertedCounts.set(from, (convertedCounts.get(from) ?? 0) + 1);
    return {
      line: row.line,
      fields: {
        ...row.fields,
        幣種: to,
        金額: convert(original),
        手續費: net ? "0" : convert(fee.amount),
        折扣: net ? "0" : convert(discount.amount),
      },
    };
  });
  const conversionNote = (index: number): string[] => {
    const note = conversionNotes.get(index);
    return note ? [note] : [];
  };

  const currenciesOf = new Map<string, Set<CurrencyCode>>();
  for (const row of rows) {
    const { 帳戶: name, 幣種: currency } = row.fields;
    if (!currenciesOf.has(name)) currenciesOf.set(name, new Set());
    currenciesOf.get(name)!.add(currency);
  }
  const cardPaymentTargets = new Set(
    rows
      .filter(
        (r) =>
          r.fields.記錄類型 === "轉入" &&
          (r.fields.主類別 === CREDIT_PAYMENT || r.fields.子類別 === CREDIT_PAYMENT),
      )
      .map((r) => r.fields.帳戶),
  );
  const initialBalances = new Map<string, number>();
  for (const row of rows) {
    if (row.fields.記錄類型 !== "初始金額") continue;
    const parsed = parseMozeAmount(row.fields.金額, row.fields.幣種);
    if (!parsed) continue;
    const key = keyOf(row.fields.帳戶, row.fields.幣種);
    initialBalances.set(key, (initialBalances.get(key) ?? 0) + parsed.amount);
  }

  const accountByKey = new Map<string, Account>();
  const sameName = (a: string, b: string) => a.trim() === b.trim();
  function resolveAccount(name: string, currency: CurrencyCode): Account {
    const key = keyOf(name, currency);
    const cached = accountByKey.get(key);
    if (cached) return cached;
    const multi = (currenciesOf.get(name)?.size ?? 0) > 1;
    const preferred = multi && mainCurrency.get(name) !== currency ? `${name} ${currency}` : name;
    const initial = initialBalances.get(key) ?? 0;
    let account = allAccounts.find(
      (a) => isRegularAccount(a) && a.currency === currency && sameName(a.name, preferred),
    );
    if (account) {
      if (initial !== 0 && initial !== account.initialBalance) {
        warnings.push(
          `帳戶「${account.name}」已存在，沿用原本的初始餘額（檔案中的初始金額沒有套用）`,
        );
      }
    } else {
      // 跟其他幣別的既有帳戶撞名時加上幣別，帳戶頁才分得出來
      let accountName = preferred;
      if (allAccounts.some((a) => isRegularAccount(a) && sameName(a.name, accountName))) {
        accountName = `${name} ${currency}`;
      }
      account = {
        id: newId(),
        name: accountName,
        type: guessAccountType(name, cardPaymentTargets.has(name)),
        currency,
        initialBalance: initial,
        archived: false,
        sortOrder: accountSortOrder++,
      };
      const rate = rates.get(currency);
      // R08：估值匯率是有日期的紀錄，記成匯入當天的一筆
      if (rate) account.exchangeRates = [{ date: importDate, rate }];
      allAccounts.push(account);
      newAccounts.push(account);
    }
    accountByKey.set(key, account);
    return account;
  }

  /** 餘額調整帳戶：每個幣別一個，已有就沿用 */
  const adjustmentAccounts: Account[] = [];
  const adjustmentByCurrency = new Map<CurrencyCode, Account>();
  function resolveAdjustmentAccount(currency: CurrencyCode): Account {
    let account =
      adjustmentByCurrency.get(currency) ??
      allAccounts.find((a) => a.type === "adjustment" && a.currency === currency);
    if (!account) {
      account = {
        id: newId(),
        name: currency === primaryCurrency ? "餘額調整" : `餘額調整 ${currency}`,
        type: "adjustment",
        currency,
        initialBalance: 0,
        archived: false,
        sortOrder: accountSortOrder++,
      };
      allAccounts.push(account);
      adjustmentAccounts.push(account);
    }
    adjustmentByCurrency.set(currency, account);
    return account;
  }

  const counterpartyByKey = new Map<string, Account>();
  const counterpartyKey = (row: MozeRow) => keyOf(counterpartyName(row), row.fields.幣種);
  function resolveCounterparty(row: MozeRow): Account {
    const name = counterpartyName(row);
    const currency = row.fields.幣種;
    const key = counterpartyKey(row);
    let account = counterpartyByKey.get(key);
    if (account) return account;
    account = allAccounts.find(
      (a) =>
        isDebtAccount(a) &&
        a.currency === currency &&
        normalizeCounterpartyName(a.name).toLowerCase() === name.toLowerCase(),
    );
    if (!account) {
      account = newCounterparty({ id: newId(), name, currency, sortOrder: accountSortOrder++ });
      allAccounts.push(account);
      newCounterparties.push(account);
    }
    counterpartyByKey.set(key, account);
    return account;
  }

  // ---- 分類 ----
  const allCategories: Category[] = [...existing.categories];
  const newCategories: Category[] = [];
  function findCategory(kind: CategoryKind, name: string, parentId?: ID): Category | undefined {
    const matches = allCategories.filter(
      (c) => c.kind === kind && c.parentId === parentId && c.name.trim() === name,
    );
    return matches.find((c) => !c.archived) ?? matches[0];
  }
  function createCategory(kind: CategoryKind, name: string, parentId?: ID): Category {
    const category: Category = {
      id: newId(),
      name,
      kind,
      archived: false,
      sortOrder: nextCategorySortOrder(allCategories, kind, parentId),
    };
    if (parentId) category.parentId = parentId;
    // 依名稱配圖示；子分類猜不到就沿用主分類的
    const icon = suggestCategoryIcon(name) ?? allCategories.find((c) => c.id === parentId)?.icon;
    if (icon) category.icon = icon;
    allCategories.push(category);
    newCategories.push(category);
    return category;
  }
  function resolveCategory(kind: CategoryKind, main: string, sub: string): ID {
    const mainName = main || sub || "其他";
    const parent = findCategory(kind, mainName) ?? createCategory(kind, mainName);
    if (!sub) return parent.id;
    return (findCategory(kind, sub, parent.id) ?? createCategory(kind, sub, parent.id)).id;
  }
  let feeCategoryId: ID | undefined;
  function resolveFeeCategory(): ID {
    feeCategoryId ??=
      defaultFeeCategoryId(allCategories) || resolveCategory("expense", "手續費", "");
    return feeCategoryId;
  }

  // ---- 專案 ----
  const allProjects: Project[] = [...existing.projects];
  const newProjects: Project[] = [];
  function resolveProject(name: string): ID | undefined {
    const trimmed = name.trim();
    if (!trimmed) return undefined;
    let project = allProjects.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase());
    if (!project) {
      project = { id: newId(), name: trimmed, archived: false };
      allProjects.push(project);
      newProjects.push(project);
    }
    return project.id;
  }

  // ---- 標籤 ----
  const allTags: Tag[] = [...(existing.tags ?? [])];
  const newTags: Tag[] = [];
  function applyTags(tx: Transaction, ...sources: MozeRow[]) {
    const names = sources.flatMap((r) => splitTags(r.fields.標籤));
    if (names.length === 0) return;
    const { ids, created } = resolveTagNames(names, allTags, newId);
    allTags.push(...created);
    newTags.push(...created);
    if (ids.length > 0) tx.tagIds = ids;
  }

  // ---- 交易 ----
  // 指紋用原始列：填不填匯率都是同一列，再匯入才認得出來
  const keys = mozeRowKeys(sourceRows);
  const existingKeys = new Set(
    existing.transactions.map((t) => t.importKey).filter((k): k is string => !!k),
  );
  const transactions: Transaction[] = [];
  const counts = { expense: 0, income: 0, transfer: 0, debt: 0, fee: 0, adjustment: 0 };
  let duplicateRowCount = 0;
  let roundedCount = 0;

  function amountOf(row: MozeRow, column: "金額" | "手續費" | "折扣"): number | null {
    const parsed = parseMozeAmount(row.fields[column], row.fields.幣種);
    if (parsed?.rounded) roundedCount += 1;
    return parsed ? parsed.amount : null;
  }

  function base(
    row: MozeRow,
    index: number,
    importKey: string,
  ): Pick<Transaction, "id" | "date" | "time" | "createdAt" | "updatedAt" | "importKey"> | null {
    const date = parseMozeDate(row.fields.日期);
    if (!date) {
      skip(row, `日期「${row.fields.日期}」無法辨識`);
      return null;
    }
    const time = parseMozeTime(row.fields.時間);
    if (time === null)
      warnings.push(`第 ${row.line} 列的時間「${row.fields.時間}」無法辨識，已略過時間`);
    const t: Pick<Transaction, "id" | "date" | "time" | "createdAt" | "updatedAt" | "importKey"> = {
      id: newId(),
      date,
      createdAt: now + index,
      updatedAt: now + index,
      importKey,
    };
    if (time) t.time = time;
    return t;
  }

  /** 外幣收支：有匯率就存 rate／baseAmount */
  function withRate(tx: Transaction, account: Account): Transaction {
    const rate = account.currency === primaryCurrency ? undefined : rates.get(account.currency);
    if (rate) {
      tx.rate = rate;
      tx.baseAmount = convertAmount(tx.amount, account.currency, rate, primaryCurrency)!;
    }
    return tx;
  }

  /** 收支（含紅利回饋、配對失敗的轉帳）：淨額決定支出或收入 */
  function addIncomeExpense(row: MozeRow, index: number, prefix: string[] = []) {
    const amount = amountOf(row, "金額");
    const fee = amountOf(row, "手續費");
    const discount = amountOf(row, "折扣");
    if (amount === null || fee === null || discount === null) {
      return skip(row, `金額「${row.fields.金額}」無法辨識`);
    }
    const net = amount + fee + discount;
    if (net === 0) return skip(row, "金額為 0");
    const b = base(row, index, keys[index]);
    if (!b) return;
    const account = resolveAccount(row.fields.帳戶, row.fields.幣種);
    const kind: CategoryKind = net < 0 ? "expense" : "income";
    const extra: string[] = [];
    if (fee !== 0) extra.push(`含手續費 ${row.fields.手續費}`);
    if (discount !== 0) extra.push(`含折扣 ${row.fields.折扣}`);
    const tx: Transaction = {
      ...b,
      type: kind,
      amount: Math.abs(net),
      accountId: account.id,
      categoryId: resolveCategory(kind, row.fields.主類別, row.fields.子類別),
    };
    const note = composeNote([...conversionNote(index), ...prefix, ...extra], row);
    if (note) tx.note = note;
    const projectId = resolveProject(row.fields.專案);
    if (projectId) tx.projectId = projectId;
    applyTags(tx, row);
    transactions.push(withRate(tx, account));
    counts[kind] += 1;
  }

  /** 餘額調整：淨額正的是「餘額調整帳戶 → 該帳戶」，負的反過來；轉帳不計入收支 */
  function addAdjustment(row: MozeRow, index: number) {
    const amount = amountOf(row, "金額");
    const fee = amountOf(row, "手續費");
    const discount = amountOf(row, "折扣");
    if (amount === null || fee === null || discount === null) {
      return skip(row, `金額「${row.fields.金額}」無法辨識`);
    }
    const net = amount + fee + discount;
    if (net === 0) return skip(row, "金額為 0");
    const b = base(row, index, keys[index]);
    if (!b) return;
    const account = resolveAccount(row.fields.帳戶, row.fields.幣種);
    const adjustment = resolveAdjustmentAccount(account.currency);
    const tx: Transaction = {
      ...b,
      type: "transfer",
      amount: Math.abs(net),
      accountId: net > 0 ? adjustment.id : account.id,
      toAccountId: net > 0 ? account.id : adjustment.id,
    };
    const label = [...new Set([row.fields.主類別, row.fields.子類別])].filter(
      (s) => s && s !== ADJUSTMENT_TYPE,
    );
    const note = composeNote([...conversionNote(index), ...label], row);
    if (note) tx.note = note;
    const projectId = resolveProject(row.fields.專案);
    if (projectId) tx.projectId = projectId;
    applyTags(tx, row);
    transactions.push(tx);
    counts.adjustment += 1;
  }

  /** 轉帳類（轉帳、應收應付）列上的手續費與折扣：另記一筆支出（或收入），記在該列的帳戶 */
  function addRowFee(
    row: MozeRow,
    index: number,
    transferId: ID | undefined,
    b: Pick<Transaction, "date" | "time" | "createdAt" | "updatedAt">,
  ) {
    const fee = amountOf(row, "手續費") ?? 0;
    const discount = amountOf(row, "折扣") ?? 0;
    const value = fee + discount;
    if (value === 0) return;
    const account = resolveAccount(row.fields.帳戶, row.fields.幣種);
    const tx: Transaction = {
      ...b,
      id: newId(),
      type: value < 0 ? "expense" : "income",
      amount: Math.abs(value),
      accountId: account.id,
      categoryId: value < 0 ? resolveFeeCategory() : resolveCategory("income", "折扣", ""),
      note: value < 0 ? TRANSFER_FEE_NOTE : "轉帳折扣",
      importKey: `${keys[index]}:fee`,
    };
    // 只有轉出方的手續費掛 feeForTransferId（T03 的表單只會把手續費放在轉出帳戶）
    if (transferId) tx.feeForTransferId = transferId;
    const projectId = resolveProject(row.fields.專案);
    if (projectId) tx.projectId = projectId;
    transactions.push(withRate(tx, account));
    counts.fee += 1;
  }

  const pairByOut = new Map(pairs.map((p) => [p.out, p.in]));
  const pairedIns = new Set(pairs.map((p) => p.in));

  rows.forEach((row, index) => {
    const type = row.fields.記錄類型;
    if (type === "初始金額") {
      // 帳戶一律建立（餘額 0 的也建，跟原 App 的帳戶清單一致）；金額已在 initialBalances
      resolveAccount(row.fields.帳戶, row.fields.幣種);
      return;
    }
    if (type === "轉入" && pairedIns.has(index)) return; // 跟轉出一起處理

    const isDuplicate =
      existingKeys.has(keys[index]) ||
      (type === "轉出" && pairByOut.has(index) && existingKeys.has(keys[pairByOut.get(index)!]));
    if (isDuplicate) {
      duplicateRowCount += type === "轉出" && pairByOut.has(index) ? 2 : 1;
      return;
    }

    switch (type) {
      case "支出":
      case "收入":
      case "紅利回饋":
        return addIncomeExpense(row, index);
      case "餘額調整":
        return addAdjustment(row, index);
      case "轉出":
      case "轉入": {
        if (unpairedSet.has(index)) {
          warnings.push(
            `第 ${row.line} 列的${type}找不到對應的${type === "轉出" ? "轉入" : "轉出"}，改記成${type === "轉出" ? "支出" : "收入"}`,
          );
          return addIncomeExpense(row, index, [`未配對的${type}`]);
        }
        const inIndex = pairByOut.get(index)!;
        const inRow = rows[inIndex];
        const outAmount = amountOf(row, "金額");
        const inAmount = amountOf(inRow, "金額");
        if (!outAmount || !inAmount) {
          skip(row, "轉帳金額為 0 或無法辨識");
          skip(inRow, "轉帳金額為 0 或無法辨識");
          return;
        }
        const b = base(row, index, keys[index]);
        if (!b) return skip(inRow, "對應的轉出列日期無法辨識");
        const from = resolveAccount(row.fields.帳戶, row.fields.幣種);
        const to = resolveAccount(inRow.fields.帳戶, inRow.fields.幣種);
        const tx: Transaction = {
          ...b,
          type: "transfer",
          amount: Math.abs(outAmount),
          accountId: from.id,
          toAccountId: to.id,
        };
        if (from.currency !== to.currency || Math.abs(inAmount) !== Math.abs(outAmount)) {
          tx.toAmount = Math.abs(inAmount);
          if (from.currency === to.currency) {
            warnings.push(`第 ${row.line}、${inRow.line} 列的轉帳兩邊金額不同，轉入方照檔案金額記`);
          }
        }
        if (from.id === to.id) warnings.push(`第 ${row.line} 列是同一個帳戶自己轉給自己`);
        const body =
          composeNote(transferLabel(row), row) ?? composeNote(transferLabel(inRow), inRow);
        const note = [...conversionNote(index), ...conversionNote(inIndex), body]
          .filter(Boolean)
          .join("・");
        if (note) tx.note = note;
        const projectId = resolveProject(row.fields.專案 || inRow.fields.專案);
        if (projectId) tx.projectId = projectId;
        applyTags(tx, row, inRow);
        transactions.push(tx);
        counts.transfer += 1;
        addRowFee(row, index, tx.id, b);
        addRowFee(inRow, inIndex, undefined, b);
        return;
      }
      case "應收款項":
      case "應付款項": {
        const amount = amountOf(row, "金額");
        if (amount === null) return skip(row, `金額「${row.fields.金額}」無法辨識`);
        if (amount === 0) return skip(row, "金額為 0");
        const b = base(row, index, keys[index]);
        if (!b) return;
        const account = resolveAccount(row.fields.帳戶, row.fields.幣種);
        const counterparty = resolveCounterparty(row);
        const out = amount < 0;
        const action = type === "應收款項" ? (out ? "代墊" : "收款") : out ? "還款" : "借入";
        const tx: Transaction = {
          ...b,
          type: "transfer",
          amount: Math.abs(amount),
          accountId: out ? account.id : counterparty.id,
          toAccountId: out ? counterparty.id : account.id,
        };
        const sub = row.fields.子類別 && row.fields.子類別 !== type ? [row.fields.子類別] : [];
        tx.note = composeNote([...conversionNote(index), action, ...sub], row);
        const projectId = resolveProject(row.fields.專案);
        if (projectId) tx.projectId = projectId;
        applyTags(tx, row);
        transactions.push(tx);
        counts.debt += 1;
        addRowFee(row, index, undefined, b);
        return;
      }
      default:
        skip(row, `不認得的記錄類型「${type}」`);
    }
  });

  if (roundedCount > 0) {
    warnings.push(`${roundedCount} 個金額的小數位數超過幣別，已四捨五入`);
  }
  for (const key of separateForeign) {
    const [name, currency] = key.split("\u001f");
    const account = accountByKey.get(key);
    if (!account) continue;
    const message = `「${name}」的 ${currency} 列沒有自己的初始金額，已另建「${account.name}」；填 ${currency} 匯率可併回原帳戶`;
    if (!warnings.includes(message)) warnings.push(message);
  }
  const foreignWithoutRate = [
    ...new Set(
      transactions
        .filter((t) => t.type !== "transfer" && t.rate === undefined)
        .map((t) => allAccounts.find((a) => a.id === t.accountId)!.currency)
        .filter((c) => c !== primaryCurrency),
    ),
  ];
  if (foreignWithoutRate.length > 0) {
    warnings.push(
      `${foreignWithoutRate.join("、")} 的收支沒有匯率，報表會標示缺匯率（可之後逐筆補）`,
    );
  }

  // ---- 餘額對照：依原 App 算法（所有列 金額 + 手續費 + 折扣）vs 匯入後 ----
  const created = [...newAccounts, ...adjustmentAccounts, ...newCounterparties];
  const expected = new Map<ID, number>(created.map((a) => [a.id, 0]));
  for (const row of rows) {
    const account = accountByKey.get(keyOf(row.fields.帳戶, row.fields.幣種));
    const sum =
      (parseMozeAmount(row.fields.金額, row.fields.幣種)?.amount ?? 0) +
      (parseMozeAmount(row.fields.手續費, row.fields.幣種)?.amount ?? 0) +
      (parseMozeAmount(row.fields.折扣, row.fields.幣種)?.amount ?? 0);
    if (account && expected.has(account.id)) {
      expected.set(account.id, expected.get(account.id)! + sum);
    }
    if (row.fields.記錄類型 === ADJUSTMENT_TYPE && account) {
      // 餘額調整帳戶＝各帳戶調整的反向
      const adjustment = adjustmentByCurrency.get(account.currency);
      if (adjustment && expected.has(adjustment.id)) {
        expected.set(adjustment.id, expected.get(adjustment.id)! - sum);
      }
    }
    if (row.fields.記錄類型 === "應收款項" || row.fields.記錄類型 === "應付款項") {
      // 對象的未結金額＝帳戶那邊流出的反向
      const cp = counterpartyByKey.get(counterpartyKey(row));
      if (cp && expected.has(cp.id)) {
        expected.set(
          cp.id,
          expected.get(cp.id)! - (parseMozeAmount(row.fields.金額, row.fields.幣種)?.amount ?? 0),
        );
      }
    }
  }
  const actual = accountBalances(created, transactions);
  const balanceChecks = created.map((account) => ({
    account,
    expected: expected.get(account.id)!,
    actual: actual.get(account.id)!,
  }));

  // 容器規則（categories.ts）：Moze 同一個主類別可能有些列沒填子類別、有些列有。
  // 主分類最後有子分類時，記在主分類本身的交易改到「〇〇（其他）」子分類
  const otherChildOf = new Map<ID, ID>();
  for (const tx of transactions) {
    const id = tx.categoryId;
    if (!id || !isContainerCategory(id, allCategories)) continue;
    let otherId = otherChildOf.get(id);
    if (!otherId) {
      const { child, created } = planOtherChild(
        allCategories.find((c) => c.id === id)!,
        allCategories,
      );
      if (created) {
        child.id = newId();
        allCategories.push(child);
        newCategories.push(child);
      }
      otherId = child.id;
      otherChildOf.set(id, otherId);
    }
    tx.categoryId = otherId;
  }

  const typeCounts = new Map<string, number>();
  for (const row of rows) {
    typeCounts.set(row.fields.記錄類型, (typeCounts.get(row.fields.記錄類型) ?? 0) + 1);
  }
  const order = (t: string) => {
    const i = (MOZE_RECORD_TYPES as readonly string[]).indexOf(t);
    return i < 0 ? MOZE_RECORD_TYPES.length : i;
  };
  const rowsByType = [...typeCounts]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => order(a.type) - order(b.type));

  return {
    records: {
      accounts: created,
      categories: newCategories,
      projects: newProjects,
      tags: newTags,
      transactions,
    },
    summary: {
      rowCount: rows.length,
      rowsByType,
      newAccounts,
      newCounterparties,
      newCategories,
      newProjects,
      newTags,
      transactionCounts: counts,
      adjustmentAccounts,
      convertedRows: [...convertedCounts].map(([currency, count]) => ({
        currency,
        rate: rates.get(currency)!,
        count,
      })),
      duplicateRowCount,
      skippedRows,
      warnings,
    },
    balanceChecks,
  };
}

/** 摘要裡「沒有要新增的東西」：整份都匯入過了 */
export function isEmptyMozeImport(plan: MozeImportPlan): boolean {
  const { records } = plan;
  return (
    records.accounts.length === 0 &&
    records.categories.length === 0 &&
    records.projects.length === 0 &&
    (records.tags?.length ?? 0) === 0 &&
    records.transactions.length === 0
  );
}
