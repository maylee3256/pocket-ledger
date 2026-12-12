"use client";

import { useId } from "react";
import { Money } from "@/components/Money/Money";
import { Input } from "@/libs/design-system/components/input";
import { evaluateAmountInput } from "@/project-library/dataTransfer/amountInput";
import { convertAmount, normalizeRateInput } from "@/project-library/dataTransfer/currency";
import type { CurrencyCode } from "@/project-library/interface/ledger";

/**
 * T13 外幣帳戶的匯率欄（記帳表單）：「1 USD = [31.5] TWD」，下方即時顯示換算後的主幣別金額，
 * 跟存檔時寫進 baseAmount 的是同一個函式（convertAmount），看到的就是會存的。
 * 匯率用系統的小數鍵盤輸入（自訂鍵盤是給金額的，小數位數規則不同）；聚焦時表單收起自訂鍵盤。
 */
export function ExchangeRateField({
  label,
  currency,
  primaryCurrency,
  value,
  onChange,
  amountInput,
  error,
  onFocus,
  onBlur,
}: {
  label: string;
  currency: CurrencyCode;
  primaryCurrency: CurrencyCode;
  value: string;
  onChange: (value: string) => void;
  /** 要換算的金額（自訂鍵盤的輸入字串，可以是算式） */
  amountInput: string;
  error?: string;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const id = useId();
  const rate = normalizeRateInput(value);
  const amount = evaluateAmountInput(amountInput, currency).amount;
  const converted =
    rate !== null && amount !== undefined
      ? convertAmount(amount, currency, rate, primaryCurrency)
      : null;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-muted-foreground">1 {currency} =</span>
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          placeholder="例如 31.5"
          aria-invalid={!!error}
          className="h-10 min-w-0 flex-1 text-right text-base tabular-nums"
        />
        <span className="shrink-0 text-muted-foreground">{primaryCurrency}</span>
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {converted !== null ? (
          <>
            約 <Money amount={converted} currency={primaryCurrency} />
            ，匯率存在這筆交易上，之後改匯率不影響
          </>
        ) : (
          `報表會以這個匯率換算成 ${primaryCurrency}`
        )}
      </p>
      {error && <p className="-mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
