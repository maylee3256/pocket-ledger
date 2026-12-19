"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { Label } from "@/libs/design-system/components/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/libs/design-system/components/sheet";
import {
  ACCOUNT_CURRENCY_OPTIONS,
  ACCOUNT_GROUP_NAME_MAX_LENGTH,
  ACCOUNT_TYPE_OPTIONS,
  accountFromDraft,
  draftFromAccount,
  normalizeGroupName,
  type AccountDraft,
  type AccountDraftErrors,
} from "@/project-library/dataTransfer/accounts";
import { appConfig } from "@/project-library/config/appConfig";
import { isValidAutopaySource } from "@/project-library/dataTransfer/cardAutopay";
import { accountRateOn } from "@/project-library/dataTransfer/currency";
import { minorDigits } from "@/project-library/dataTransfer/money";
import type { Account } from "@/project-library/interface/ledger";

/**
 * 新增（帳戶頁）／修改（帳戶明細頁）帳戶的底部表單。T01 之後會有共用的底部表單元件，這裡先自含、保持簡單。
 * 開關由父層控制。
 */
export function AccountFormSheet({
  open,
  onOpenChange,
  account,
  newBase,
  groupNames,
  accounts,
  onSave,
  onToggleArchive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 有值是修改，沒值是新增 */
  account?: Account;
  /** 新增時的 id 與排序 */
  newBase: Pick<Account, "id" | "sortOrder">;
  /** 既有群組名稱（A02），表單上可直接點選 */
  groupNames: readonly string[];
  /** 全部帳戶：信用卡自動扣繳選扣款帳戶用 */
  accounts: readonly Account[];
  onSave: (account: Account) => Promise<void>;
  /** 修改時才需要（帳戶明細頁），新增不會顯示封存按鈕 */
  onToggleArchive?: (account: Account) => Promise<void>;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[90dvh] max-w-md overflow-y-auto rounded-t-2xl pb-safe"
      >
        <SheetHeader>
          <SheetTitle>{account ? "修改帳戶" : "新增帳戶"}</SheetTitle>
          <SheetDescription className="sr-only">
            設定帳戶名稱、群組、類型、幣別與初始餘額
          </SheetDescription>
        </SheetHeader>
        {/* Radix 關閉後會卸載內容，下次開啟草稿自然重設；key 讓切換帳戶時也重設 */}
        <AccountForm
          key={account?.id ?? newBase.id}
          account={account}
          newBase={newBase}
          groupNames={groupNames}
          accounts={accounts}
          onSave={onSave}
          onToggleArchive={onToggleArchive}
        />
      </SheetContent>
    </Sheet>
  );
}

function AccountForm({
  account,
  newBase,
  groupNames,
  accounts,
  onSave,
  onToggleArchive,
}: {
  account?: Account;
  newBase: Pick<Account, "id" | "sortOrder">;
  groupNames: readonly string[];
  accounts: readonly Account[];
  onSave: (account: Account) => Promise<void>;
  /** 修改時才需要（帳戶明細頁），新增不會顯示封存按鈕 */
  onToggleArchive?: (account: Account) => Promise<void>;
}) {
  const [draft, setDraft] = useState<AccountDraft>(() => draftFromAccount(account));
  const [errors, setErrors] = useState<AccountDraftErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const update = <K extends keyof AccountDraft>(key: K, value: AccountDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  async function run(action: () => Promise<void>) {
    setSaving(true);
    setSaveError(undefined);
    try {
      await action();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "儲存失敗");
      setSaving(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const result = accountFromDraft(draft, account ?? newBase, appConfig.defaultCurrency);
    if (result.errors) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void run(() => onSave(result.account));
  }

  const isCredit = draft.type === "credit";
  const currentGroup = normalizeGroupName(draft.group);
  const allowsDecimal = minorDigits(draft.currency) > 0;
  const isForeign = draft.currency !== appConfig.defaultCurrency;
  const latestRate = account ? accountRateOn(account) : undefined;
  // 自動扣繳的扣款帳戶：同幣別、未封存的一般帳戶（不含信用卡與自己）
  const selfId = account?.id ?? newBase.id;
  const selfCard = { id: selfId, currency: draft.currency };
  const autopaySources = accounts
    .filter((a) => isValidAutopaySource(selfCard, a))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const autopayFrom = draft.autopayFromAccountId ?? "";
  const autopayOn = autopayFrom !== "";
  const autopaySourceValid = autopaySources.some((a) => a.id === autopayFrom);
  const savedFrom = accounts.find((a) => a.id === autopayFrom);

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 px-4">
      <Field label="名稱" error={errors.name}>
        {(id, describedBy) => (
          <Input
            id={id}
            value={draft.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="例如：錢包、薪轉戶"
            autoComplete="off"
            enterKeyHint="next"
            maxLength={30}
            aria-invalid={!!errors.name}
            aria-describedby={describedBy}
            className="h-10"
          />
        )}
      </Field>

      <Field label="群組" error={errors.group}>
        {(id, describedBy) => (
          <div className="space-y-2">
            {/* 原生 datalist 在 iOS 只在鍵盤上方給建議、不好發現，改成可點的既有群組 */}
            {groupNames.length > 0 && (
              <div role="group" aria-label="選擇既有群組" className="flex flex-wrap gap-2">
                {["", ...groupNames].map((name) => (
                  <Button
                    key={name}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={(currentGroup ?? "") === name}
                    onClick={() => update("group", name)}
                    className="h-8 rounded-full px-3 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-foreground dark:aria-pressed:border-primary"
                  >
                    {name || "未分組"}
                  </Button>
                ))}
              </div>
            )}
            <Input
              id={id}
              value={draft.group}
              onChange={(e) => update("group", e.target.value)}
              placeholder="或輸入新群組，例如：日常、儲蓄、投資"
              autoComplete="off"
              enterKeyHint="next"
              maxLength={ACCOUNT_GROUP_NAME_MAX_LENGTH}
              aria-invalid={!!errors.group}
              aria-describedby={describedBy}
              className="h-10"
            />
          </div>
        )}
      </Field>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">類型</legend>
        <div className="grid grid-cols-3 gap-2">
          {ACCOUNT_TYPE_OPTIONS.map((o) => (
            <Button
              key={o.value}
              type="button"
              variant="outline"
              aria-pressed={draft.type === o.value}
              onClick={() => update("type", o.value)}
              className="h-10 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-foreground dark:aria-pressed:border-primary"
            >
              {o.label}
            </Button>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <Field label="幣別">
          {(id) => (
            // 原生 select 在 iOS 會跳出系統滾輪，比自製下拉穩定好按
            <select
              id={id}
              value={draft.currency}
              onChange={(e) => update("currency", e.target.value)}
              className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
            >
              {ACCOUNT_CURRENCY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="初始餘額" error={errors.initialBalance}>
          {(id, describedBy) => (
            <div className="flex gap-2">
              {/* iOS 的數字鍵盤沒有負號，另給一顆按鈕切換正負，信用卡欠款才輸入得了 */}
              <Button
                type="button"
                variant="outline"
                className="h-10 w-10 shrink-0 text-base"
                aria-label="切換正負號"
                onClick={() => update("initialBalance", toggleSign(draft.initialBalance))}
              >
                ±
              </Button>
              <Input
                id={id}
                value={draft.initialBalance}
                onChange={(e) => update("initialBalance", e.target.value)}
                placeholder="0"
                inputMode={allowsDecimal ? "decimal" : "numeric"}
                autoComplete="off"
                aria-invalid={!!errors.initialBalance}
                aria-describedby={describedBy}
                className="h-10 text-right tabular-nums"
              />
            </div>
          )}
        </Field>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        {isCredit ? "信用卡欠款請輸入負數（按 ± 切換），例如 -5000。" : "按 ± 可輸入負數。"}
        {allowsDecimal ? ` ${draft.currency} 最多 ${minorDigits(draft.currency)} 位小數。` : ""}
        {account && account.currency !== draft.currency ? " 變更幣別不會換算既有交易金額。" : ""}
      </p>

      {isForeign && (
        // T13：外幣帳戶的估值匯率，只影響淨資產、群組小計與走勢；每筆交易的換算存在交易上，不受影響。
        // R08：只有一個輸入欄，存檔時跟最新一筆不同就記成今天的一筆（同一天覆蓋），過去的紀錄不列出
        <Field label="估值匯率（選填）" error={errors.exchangeRate}>
          {(id, describedBy) => (
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm">
                <span className="shrink-0 text-muted-foreground">1 {draft.currency} =</span>
                <Input
                  id={id}
                  value={draft.exchangeRate ?? ""}
                  onChange={(e) => update("exchangeRate", e.target.value)}
                  placeholder="例如 31.5"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={!!errors.exchangeRate}
                  aria-describedby={describedBy}
                  className="h-10 text-right tabular-nums"
                />
                <span className="shrink-0 text-muted-foreground">{appConfig.defaultCurrency}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                用來把餘額換算進淨資產；改了會記成今天的匯率，之前月份的走勢仍用當時的匯率。
                {latestRate
                  ? latestRate.date
                    ? `目前是 ${latestRate.date} 記的。`
                    : "目前的匯率沒有記錄日期，套用到所有月份。"
                  : ` 沒填就用最近一筆 ${draft.currency} 交易的匯率。`}
                不會改變已記交易的換算。
              </p>
            </div>
          )}
        </Field>
      )}

      {isCredit && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="結帳日（每月）" error={errors.statementDay}>
            {(id, describedBy) => (
              <Input
                id={id}
                value={draft.statementDay}
                onChange={(e) => update("statementDay", e.target.value)}
                placeholder="1–31"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={!!errors.statementDay}
                aria-describedby={describedBy}
                className="h-10"
              />
            )}
          </Field>
          <Field label="繳款日（每月）" error={errors.dueDay}>
            {(id, describedBy) => (
              <Input
                id={id}
                value={draft.dueDay}
                onChange={(e) => update("dueDay", e.target.value)}
                placeholder="1–31"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={!!errors.dueDay}
                aria-describedby={describedBy}
                className="h-10"
              />
            )}
          </Field>
        </div>
      )}

      {isCredit && (
        <Field label="信用額度" error={errors.creditLimit}>
          {(id, describedBy) => (
            <Input
              id={id}
              value={draft.creditLimit ?? ""}
              onChange={(e) => update("creditLimit", e.target.value)}
              placeholder="未設定"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={!!errors.creditLimit}
              aria-describedby={describedBy}
              className="h-10 text-right tabular-nums"
            />
          )}
        </Field>
      )}

      {isCredit && (
        // 信用卡自動扣繳：到繳款日、該期對帳完時自動記一筆繳款（dataTransfer/cardAutopay.ts）
        <div className="space-y-3 rounded-lg border p-3">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={autopayOn}
              disabled={!autopayOn && autopaySources.length === 0}
              onChange={(e) =>
                update(
                  "autopayFromAccountId",
                  e.target.checked ? (autopaySources[0]?.id ?? "") : "",
                )
              }
              className="mt-0.5 size-5 shrink-0 accent-primary"
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">自動扣繳</span>
              <span className="block text-xs text-muted-foreground">
                {autopaySources.length === 0 && !autopayOn
                  ? `需要一個 ${draft.currency} 的銀行或現金等帳戶當扣款帳戶。`
                  : "繳款日當天自動記一筆繳款，金額是該期未繳；該期還沒對帳完就先不繳，首頁會提醒。"}
              </span>
            </span>
          </label>
          {autopayOn && (
            <Field label="扣款帳戶" error={errors.autopay}>
              {(id, describedBy) => (
                <div className="space-y-1">
                  <select
                    id={id}
                    value={autopayFrom}
                    onChange={(e) => update("autopayFromAccountId", e.target.value)}
                    aria-invalid={!!errors.autopay || !autopaySourceValid}
                    aria-describedby={describedBy}
                    className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                  >
                    {!autopaySourceValid && (
                      <option value={autopayFrom}>
                        {savedFrom?.name ?? "（已刪除的帳戶）"}（已失效）
                      </option>
                    )}
                    {autopaySources.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  {!autopaySourceValid && (
                    <p className="text-xs text-destructive">
                      扣款帳戶已封存、刪除或幣別不同，不會自動繳款，請改選其他帳戶。
                    </p>
                  )}
                </div>
              )}
            </Field>
          )}
        </div>
      )}

      <label className="flex items-start gap-3 rounded-lg border p-3">
        <input
          type="checkbox"
          checked={!draft.excludeFromNetWorth}
          onChange={(e) => update("excludeFromNetWorth", !e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-primary"
        />
        <span className="space-y-0.5">
          <span className="block text-sm font-medium">納入淨資產計算</span>
          <span className="block text-xs text-muted-foreground">
            取消後，餘額不計入總資產、總負債與淨資產走勢（含過去月份）。
          </span>
        </span>
      </label>

      {saveError && (
        <p role="alert" className="text-sm text-destructive">
          {saveError}
        </p>
      )}

      <SheetFooter className="px-0">
        <Button type="submit" size="lg" className="h-11" disabled={saving}>
          儲存
        </Button>
        {account && onToggleArchive && (
          <Button
            type="button"
            variant={account.archived ? "outline" : "destructive"}
            size="lg"
            className="h-11"
            disabled={saving}
            onClick={() => void run(() => onToggleArchive(account))}
          >
            {account.archived ? "取消封存" : "封存帳戶"}
          </Button>
        )}
        {account && !account.archived && (
          <p className="text-center text-xs text-muted-foreground">
            封存後不會出現在記帳選單，既有交易與餘額都會保留。
          </p>
        )}
      </SheetFooter>
    </form>
  );
}

function toggleSign(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("-") ? trimmed.slice(1) : `-${trimmed}`;
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children(id, error ? errorId : undefined)}
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
