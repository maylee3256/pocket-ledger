/**
 * X02 分期的規則：金額切分、每期日期、產生／整組修改／整組刪除、分組顯示。
 * 「各期加總等於總額」的數字驗證都在 installments.test.ts。
 *
 * ## 產生方式：建立時一次產生全部期數
 * 不沿用 X01 的「開 App 時補產生到今天」，因為：
 * - 一組分期的期數、每期金額在刷卡當下就確定了，全部存成交易才能在分期頁看到總額、已繳幾期，
 *   整組修改／刪除也只是一次 saveTransactions（同一個資料庫交易，要嘛全成功要嘛全不變）。
 * - 信用卡帳單（A04）依交易日期歸到各期帳單，未來幾期自然出現在之後的帳單裡。
 * 代價：未來日期的交易會計入帳戶目前餘額（餘額不看日期），信用卡會顯示整筆的未繳欠款，
 * 這也是實際欠銀行的金額；月報、預算依日期計算，只算到當月那一期。
 *
 * ## 金額
 * 總額（整數最小單位）÷ 期數取整數，每期一樣，除不盡的尾差全部放最後一期，所以加總一定等於總額。
 * 金額本來就是該幣別的最小單位（USD 是分、JPY 是円），切出來的每期自然符合幣別的小數位數。
 * 外幣分期的主幣別金額（baseAmount）用同一個方式切「總額換算後的主幣別金額」，
 * 各期的主幣別金額加總才會等於整筆換算的結果（不是每期各自四捨五入）。
 *
 * ## 日期
 * 第 k 期 = 第一期日期 + k 個月，跟週期交易同一套（recurring.ts 的 occurrenceDate）：
 * 1/31 起的分期，2 月記在 2/28（閏年 2/29），3 月回到 3/31。
 */
import type { ID, ISODate, Transaction } from "../interface/ledger";
import { LedgerIntegrityError } from "./ledgerIntegrity";
import { occurrenceDate } from "./recurring";

export const INSTALLMENT_COUNT_MIN = 2;
export const INSTALLMENT_COUNT_MAX = 60;

export class InstallmentRuleError extends LedgerIntegrityError {
  constructor(message: string) {
    super(message);
    this.name = "InstallmentRuleError";
  }
}

/** 總額切成 count 期：前面每期 floor(total / count)，尾差放最後一期 */
export function splitInstallments(total: number, count: number): number[] {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new InstallmentRuleError(`期數必須是正整數，收到 ${count}`);
  }
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new InstallmentRuleError(`總額必須是非負整數最小單位，收到 ${total}`);
  }
  const each = Math.floor(total / count);
  const amounts = Array.from({ length: count }, () => each);
  amounts[count - 1] = total - each * (count - 1);
  return amounts;
}

/** 每一期的日期（第一期就是 firstDate）；月底日期規則同週期交易 */
export function installmentDates(firstDate: ISODate, count: number): ISODate[] {
  return Array.from({ length: count }, (_, i) => occurrenceDate(firstDate, "monthly", 1, i));
}

/** 同一組的交易 id 由組 id + 期數決定：整組修改時同一期覆蓋同一筆，連按兩次確認也不會多寫 */
export function installmentTransactionId(groupId: ID, index: number): ID {
  return `${groupId}#${index}`;
}

/** 存檔前檢查，訊息直接給使用者看 */
export function validateInstallment(
  template: Pick<Transaction, "type" | "amount" | "feeForTransferId">,
  count: number,
): void {
  if (template.type === "transfer") throw new InstallmentRuleError("分期只能用在收入或支出");
  if (
    !Number.isSafeInteger(count) ||
    count < INSTALLMENT_COUNT_MIN ||
    count > INSTALLMENT_COUNT_MAX
  ) {
    throw new InstallmentRuleError(
      `期數要是 ${INSTALLMENT_COUNT_MIN} 到 ${INSTALLMENT_COUNT_MAX} 的整數`,
    );
  }
  if (template.amount < count) throw new InstallmentRuleError("總額太小，每期至少要有最小單位 1");
}

export interface InstallmentBuildResult {
  transactions: Transaction[];
  /** 整組修改時要刪掉的舊交易（期數變少、或之前個別改過 id 不在新的期數裡） */
  deleteIds: ID[];
}

/**
 * 依範本產生一組分期：template 是記帳表單存出來的交易，amount 是總額、date 是第一期、
 * baseAmount（外幣）是總額換算的主幣別金額；template.id 當成組 id。
 * existing 是同組既有的交易（整組修改時）：同一期沿用原本的 createdAt，多出來的期數列進 deleteIds。
 * 整組修改會覆蓋個別改過的期數（金額、備註等都回到範本）。
 */
export function buildInstallments(
  template: Transaction,
  count: number,
  options: { existing?: readonly Transaction[]; now?: number } = {},
): InstallmentBuildResult {
  validateInstallment(template, count);
  const groupId = template.installment?.groupId ?? template.id;
  const amounts = splitInstallments(template.amount, count);
  const bases =
    template.baseAmount !== undefined ? splitInstallments(template.baseAmount, count) : undefined;
  const dates = installmentDates(template.date, count);
  const existingById = new Map(options.existing?.map((t) => [t.id, t]));
  const now = options.now ?? Date.now();

  const transactions = amounts.map((amount, i): Transaction => {
    const id = installmentTransactionId(groupId, i + 1);
    const tx: Transaction = {
      ...template,
      id,
      amount,
      date: dates[i],
      installment: { groupId, index: i + 1, count },
      createdAt: existingById.get(id)?.createdAt ?? template.createdAt,
      updatedAt: now,
    };
    // 分期沒有時間（同週期交易）；手續費關聯、匯入指紋不屬於分期
    delete tx.time;
    delete tx.feeForTransferId;
    delete tx.settlementForTransferId;
    delete tx.debtClearingId;
    delete tx.importKey;
    delete tx.baseAmount;
    if (bases) tx.baseAmount = bases[i];
    return tx;
  });
  const keep = new Set(transactions.map((t) => t.id));
  const deleteIds = (options.existing ?? []).map((t) => t.id).filter((id) => !keep.has(id));
  return { transactions, deleteIds };
}

export interface InstallmentGroup {
  groupId: ID;
  /** 依期數排序；使用者個別刪掉的期數不在裡面 */
  transactions: Transaction[];
  /** 現存各期加總 */
  total: number;
  /** 建立時設定的期數 */
  count: number;
  firstDate: ISODate;
  lastDate: ISODate;
}

/** 把有分期資訊的交易依組分好；最後一期日期新的在前 */
export function groupInstallments(transactions: readonly Transaction[]): InstallmentGroup[] {
  const byGroup = new Map<ID, Transaction[]>();
  for (const tx of transactions) {
    if (!tx.installment) continue;
    const list = byGroup.get(tx.installment.groupId);
    if (list) list.push(tx);
    else byGroup.set(tx.installment.groupId, [tx]);
  }
  return [...byGroup.entries()]
    .map(([groupId, list]) => {
      const sorted = [...list].sort((a, b) => a.installment!.index - b.installment!.index);
      return {
        groupId,
        transactions: sorted,
        total: sorted.reduce((sum, t) => sum + t.amount, 0),
        count: Math.max(...sorted.map((t) => t.installment!.count)),
        firstDate: sorted.reduce((m, t) => (t.date < m ? t.date : m), sorted[0].date),
        lastDate: sorted.reduce((m, t) => (t.date > m ? t.date : m), sorted[0].date),
      };
    })
    .sort((a, b) =>
      a.lastDate !== b.lastDate
        ? a.lastDate < b.lastDate
          ? 1
          : -1
        : a.groupId < b.groupId
          ? -1
          : 1,
    );
}

/** 已到期（日期 ≤ today）的期數 */
export function paidInstallmentCount(group: InstallmentGroup, today: ISODate): number {
  return group.transactions.filter((t) => t.date <= today).length;
}

/**
 * 整組修改時帶進表單的範本：第一期的帳戶、分類、備註、專案、匯率，金額是現存各期加總、日期是第一期。
 * id 用組 id，存檔後 buildInstallments 依它找回同一組。
 */
export function installmentTemplate(group: InstallmentGroup): Transaction {
  const first = group.transactions[0];
  const template: Transaction = {
    ...first,
    id: group.groupId,
    amount: group.total,
    date: group.firstDate,
  };
  delete template.installment;
  delete template.baseAmount;
  if (group.transactions.every((t) => t.baseAmount !== undefined)) {
    template.baseAmount = group.transactions.reduce((s, t) => s + t.baseAmount!, 0);
  }
  return template;
}

/** 列表上的期數標示，例如「分期 2/6」 */
export function installmentLabel(tx: Pick<Transaction, "installment">): string | undefined {
  return tx.installment ? `分期 ${tx.installment.index}/${tx.installment.count}` : undefined;
}
