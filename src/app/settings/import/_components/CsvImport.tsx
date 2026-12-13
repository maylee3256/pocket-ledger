"use client";

import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, FileInput, TriangleAlert } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { newId } from "@/libs/shared-library/newId";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import { accountTypeLabel } from "@/project-library/dataTransfer/accounts";
import { normalizeRateInput, RATE_INPUT_HINT } from "@/project-library/dataTransfer/currency";
import {
  isEmptyMozeImport,
  parseMozeCsv,
  planMozeImport,
  suggestMozeRates,
  type MozeImportExisting,
  type MozeRow,
} from "@/project-library/dataTransfer/mozeImport";
import type { CurrencyCode } from "@/project-library/interface/ledger";

interface Selected {
  fileName: string;
  rows: MozeRow[];
  existing: MozeImportExisting;
  /** 這次預覽的 id 前綴與時間：改匯率重算時新帳戶、分類的 id 不變 */
  idPrefix: string;
  now: number;
}

type Stage =
  | { kind: "idle" }
  | { kind: "preview"; selected: Selected }
  | { kind: "done"; transactions: number; accounts: number };

/**
 * 匯入 CSV（D04）：選檔 → 顯示摘要（新增的帳戶、分類、專案、交易筆數、略過的列、餘額對照）→ 確認後一次寫入。
 * 規則全在 dataTransfer/mozeImport.ts；這裡只負責讀檔、輸入匯率與顯示。
 * 匯入是「新增」，不會覆蓋或刪除現有資料；已匯入過的列依指紋略過，重選同一個檔案不會重複。
 */
export function CsvImport() {
  const { source, notifyChanged } = useLedgerSource();
  const fileInput = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rateInputs, setRateInputs] = useState<Map<CurrencyCode, string>>(new Map());
  /** 檔案裡有換匯紀錄、拿得到預設匯率的幣別；沒有的（例如只刷卡沒換匯的 KRW）提示怎麼自己算 */
  const [suggestedRates, setSuggestedRates] = useState<ReadonlySet<CurrencyCode>>(new Set());

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const rows = parseMozeCsv(await file.text());
      const [accounts, categories, projects, transactions, tags] = await Promise.all([
        source.listAccounts(),
        source.listCategories(),
        source.listProjects(),
        source.listTransactions(),
        source.listTags(),
      ]);
      const suggested = suggestMozeRates(rows, appConfig.defaultCurrency);
      setRateInputs(suggested);
      setSuggestedRates(new Set(suggested.keys()));
      setStage({
        kind: "preview",
        selected: {
          fileName: file.name,
          rows,
          existing: { accounts, categories, projects, transactions, tags },
          idPrefix: newId(),
          now: Date.now(),
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const selected = stage.kind === "preview" ? stage.selected : undefined;
  const foreignCurrencies = useMemo(
    () =>
      selected
        ? [...new Set(selected.rows.map((r) => r.fields.幣種))].filter(
            (c) => c && c !== appConfig.defaultCurrency,
          )
        : [],
    [selected],
  );
  const invalidRates = foreignCurrencies.filter(
    (c) => (rateInputs.get(c) ?? "").trim() !== "" && !normalizeRateInput(rateInputs.get(c)!),
  );
  const plan = useMemo(() => {
    if (!selected) return undefined;
    let n = 0;
    return planMozeImport(selected.rows, selected.existing, {
      primaryCurrency: appConfig.defaultCurrency,
      newId: () => `${selected.idPrefix}-${n++}`,
      now: selected.now,
      rates: rateInputs,
    });
  }, [selected, rateInputs]);

  async function handleImport() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      await source.importRecords(plan.records);
      notifyChanged();
      setStage({
        kind: "done",
        transactions: plan.records.transactions.length,
        accounts: plan.records.accounts.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      {stage.kind === "idle" && (
        <>
          <p className="text-sm text-muted-foreground">
            匯入其他記帳 App 匯出的 CSV（欄位：帳戶、幣種、記錄類型、主類別、子類別、金額、手續費、
            折扣、名稱、商家、日期、時間、專案、描述、標籤、對象）。缺少的帳戶、分類、專案、標籤與往來對象會自動建立；
            匯入前會先顯示摘要。
          </p>
          <p className="text-sm text-muted-foreground">
            建議先到設定頁匯出一次備份。匯入只會新增資料，不會覆蓋；同一個檔案匯入兩次，已匯入過的列會自動略過。
          </p>
        </>
      )}

      {stage.kind !== "done" && (
        <>
          <Button
            variant={stage.kind === "idle" ? "default" : "outline"}
            size="lg"
            className="h-10 w-full"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            <FileInput /> {stage.kind === "idle" ? "選擇 CSV 檔" : "換一個檔案"}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="text/csv,.csv"
            className="sr-only"
            tabIndex={-1}
            aria-label="選擇 CSV 檔"
            onChange={handleFileChange}
          />
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {selected && plan && (
        <>
          <Section title={`檔案：${selected.fileName}`}>
            <p>
              共 {plan.summary.rowCount} 列：
              {plan.summary.rowsByType.map((t) => `${t.type} ${t.count}`).join("、")}
            </p>
          </Section>

          {isEmptyMozeImport(plan) ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              這個檔案的資料都已經匯入過了，沒有要新增的內容。
            </p>
          ) : (
            <Section title="將新增">
              <ul className="space-y-1">
                <li>
                  交易 {plan.records.transactions.length} 筆（支出{" "}
                  {plan.summary.transactionCounts.expense}、收入{" "}
                  {plan.summary.transactionCounts.income}、轉帳{" "}
                  {plan.summary.transactionCounts.transfer}、 應收應付{" "}
                  {plan.summary.transactionCounts.debt}、手續費 {plan.summary.transactionCounts.fee}
                  {plan.summary.transactionCounts.adjustment > 0 &&
                    `、餘額調整 ${plan.summary.transactionCounts.adjustment}`}
                  ）
                </li>
                {plan.summary.transactionCounts.adjustment > 0 && (
                  <li className="text-xs text-muted-foreground">
                    餘額調整記成跟隱藏的「餘額調整」帳戶之間的轉帳，不計入收支與淨資產
                  </li>
                )}
                {plan.summary.convertedRows.length > 0 && (
                  <li>
                    外幣列換算回原帳戶：
                    {plan.summary.convertedRows
                      .map((c) => `${c.currency} ${c.count} 列（× ${c.rate}）`)
                      .join("、")}
                  </li>
                )}
                <li>分類 {plan.summary.newCategories.length} 個</li>
                {plan.summary.newTags.length > 0 && (
                  <li>標籤：{plan.summary.newTags.map((t) => t.name).join("、")}</li>
                )}
                {plan.summary.newProjects.length > 0 && (
                  <li>專案：{plan.summary.newProjects.map((p) => p.name).join("、")}</li>
                )}
                {plan.summary.newCounterparties.length > 0 && (
                  <li>往來對象：{plan.summary.newCounterparties.map((a) => a.name).join("、")}</li>
                )}
              </ul>
              {plan.summary.newAccounts.length > 0 && (
                <div className="space-y-1 pt-2">
                  <p className="font-medium">
                    帳戶 {plan.summary.newAccounts.length} 個（類型之後可在帳戶頁修改）
                  </p>
                  <ul className="divide-y rounded-lg border">
                    {plan.summary.newAccounts.map((a) => (
                      <li key={a.id} className="flex items-center gap-2 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate">{a.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {accountTypeLabel(a.type)}・{a.currency}
                        </span>
                        <span className="shrink-0 text-right text-xs">
                          初始 <Money amount={a.initialBalance} currency={a.currency} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>
          )}

          {foreignCurrencies.length > 0 && !isEmptyMozeImport(plan) && (
            <Section title="外幣匯率（選填）">
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>1 單位外幣 = 多少 {appConfig.defaultCurrency}，會用在：</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    {appConfig.defaultCurrency}{" "}
                    帳戶裡的外幣列（例如台幣信用卡刷港幣）：換算成台幣記在原帳戶，備註寫原始金額與匯率。
                    留空就另建一個外幣帳戶。
                  </li>
                  <li>
                    外幣帳戶的收支：存匯率給報表換算，之後可逐筆修改。留空就不換算，報表標示缺匯率。
                  </li>
                </ul>
                <p>預設值取自檔案中最近一次換匯。</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {foreignCurrencies.map((c) => (
                  <label key={c} className="block space-y-1">
                    <span className="text-xs font-medium">{c}</span>
                    <Input
                      value={rateInputs.get(c) ?? ""}
                      inputMode="decimal"
                      placeholder="不換算"
                      className="h-10 text-base tabular-nums"
                      aria-invalid={invalidRates.includes(c)}
                      onChange={(e) =>
                        setRateInputs((m) => new Map(m).set(c, e.target.value.trim()))
                      }
                    />
                  </label>
                ))}
              </div>
              {foreignCurrencies.some((c) => !suggestedRates.has(c)) && (
                <p className="text-xs text-muted-foreground">
                  {foreignCurrencies.filter((c) => !suggestedRates.has(c)).join("、")}{" "}
                  在檔案裡沒有換匯紀錄可當預設值：可以用信用卡帳單上的實際{" "}
                  {appConfig.defaultCurrency} 金額 ÷ 外幣金額來算。
                </p>
              )}
              {invalidRates.length > 0 && (
                <p className="text-xs text-destructive">
                  {invalidRates.join("、")}：{RATE_INPUT_HINT}
                </p>
              )}
            </Section>
          )}

          {(plan.summary.duplicateRowCount > 0 ||
            plan.summary.skippedRows.length > 0 ||
            plan.summary.warnings.length > 0) && (
            <Section title="注意">
              <ul className="list-disc space-y-1 pl-5">
                {plan.summary.duplicateRowCount > 0 && (
                  <li>{plan.summary.duplicateRowCount} 列已經匯入過，這次略過</li>
                )}
                {plan.summary.skippedRows.length > 0 && (
                  <li>
                    {plan.summary.skippedRows.length} 列不匯入：
                    {plan.summary.skippedRows
                      .slice(0, 5)
                      .map((s) => `第 ${s.line} 行（${s.reason}）`)
                      .join("、")}
                    {plan.summary.skippedRows.length > 5 && " 等"}
                  </li>
                )}
                {plan.summary.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Section>
          )}

          {plan.balanceChecks.length > 0 && <BalanceCheck plan={plan} />}

          {!isEmptyMozeImport(plan) && (
            <Button
              size="lg"
              className="h-10 w-full"
              disabled={busy || invalidRates.length > 0}
              onClick={handleImport}
            >
              確認匯入 {plan.records.transactions.length} 筆交易
            </Button>
          )}
        </>
      )}

      {stage.kind === "done" && (
        <div className="flex flex-col items-center gap-3 rounded-xl border px-4 py-8 text-center">
          <CheckCircle2 className="size-8 text-primary" aria-hidden />
          <p className="text-sm">
            已匯入 {stage.transactions} 筆交易
            {stage.accounts > 0 ? `，新增 ${stage.accounts} 個帳戶與往來對象` : ""}。
          </p>
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <Link href="/accounts">看帳戶</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/">看明細</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm">
      <h2 className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

/** 新建帳戶的最後餘額：依原 App 的算法與匯入後的結果對照，全部一致時只顯示一行 */
function BalanceCheck({ plan }: { plan: NonNullable<ReturnType<typeof planMozeImport>> }) {
  const mismatched = plan.balanceChecks.filter((c) => c.expected !== c.actual);
  if (mismatched.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden />
        {plan.balanceChecks.length} 個帳戶與往來對象的最後餘額都跟原檔案一致
      </p>
    );
  }
  return (
    <Section title="餘額對不上的帳戶">
      <ul className="space-y-1">
        {mismatched.map(({ account, expected, actual }) => (
          <li key={account.id} className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <span className="min-w-0 flex-1">
              {account.name}：原檔案 <Money amount={expected} currency={account.currency} />
              ，匯入後 <Money amount={actual} currency={account.currency} />
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
