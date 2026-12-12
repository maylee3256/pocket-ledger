"use client";

import { useState } from "react";
import { Minus, Plus, Trash2, X } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet/BottomSheet";
import { useToast } from "@/components/Toast/ToastProvider";
import {
  TransactionForm,
  type TransactionFormSubmission,
} from "@/components/Transaction/TransactionForm";
import { Button } from "@/libs/design-system/components/button";
import { Input } from "@/libs/design-system/components/input";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  describeRecurrence,
  RECURRING_FREQUENCY_OPTIONS,
  RECURRING_INTERVAL_MAX,
  ruleFromSubmission,
  transactionFromRule,
} from "@/project-library/dataTransfer/recurring";
import { todayISO } from "@/project-library/dataTransfer/transactions";
import { runDueRecurring } from "@/project-library/fetcher/runDueRecurring";
import type {
  ISODate,
  RecurringFrequency,
  RecurringRule,
} from "@/project-library/interface/ledger";
import type { RecurringLists } from "./RecurringManager";

const UNIT_LABEL: Record<RecurringFrequency, string> = {
  daily: "天",
  weekly: "週",
  monthly: "個月",
  yearly: "年",
};

/**
 * 新增或修改一條週期規則。上半部就是記帳表單（金額、帳戶、分類、匯率、備註、專案），
 * 日期欄是「下一次的日期」；下面加上頻率、間隔與結束日期。存檔後立即補記到今天。
 */
export function RecurringRuleSheet({
  open,
  onOpenChange,
  formKey,
  rule,
  lists,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  formKey: number;
  /** 省略為新增 */
  rule?: RecurringRule;
  lists: RecurringLists;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const { show: showToast } = useToast();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const deleting = confirmDelete === formKey;

  async function handleDelete() {
    if (!rule) return;
    if (!deleting) return setConfirmDelete(formKey);
    try {
      await source.deleteRecurringRule(rule.id);
      notifyChanged();
      onOpenChange(false);
      showToast({ message: "已刪除週期交易；已記的交易保留" });
    } catch (e) {
      showToast({ message: `刪除失敗：${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={rule ? "修改週期交易" : "新增週期交易"}
      description="設定金額、帳戶、分類與重複的頻率"
      headerActions={
        rule && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => void handleDelete()}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 aria-hidden />
            {deleting ? "確定刪除？" : "刪除"}
          </Button>
        )
      }
      onOpenAutoFocus={(e) => e.preventDefault()}
      size="full"
    >
      <RuleEditor
        key={formKey}
        rule={rule}
        lists={lists}
        onSaved={(created) => {
          notifyChanged();
          onOpenChange(false);
          showToast({
            message: created > 0 ? `已儲存，補記了 ${created} 筆到今天` : "已儲存週期交易",
          });
        }}
      />
    </BottomSheet>
  );
}

function RuleEditor({
  rule,
  lists,
  onSaved,
}: {
  rule?: RecurringRule;
  lists: RecurringLists;
  onSaved: (created: number) => void;
}) {
  const { source } = useLedgerSource();
  const [frequency, setFrequency] = useState<RecurringFrequency>(rule?.frequency ?? "monthly");
  const [interval, setIntervalCount] = useState(rule?.interval ?? 1);
  const [endDate, setEndDate] = useState<ISODate | "">(rule?.endDate ?? "");
  // 編輯時表單帶入規則的範本；日期是下一次的日期
  const [transaction] = useState(() => (rule ? transactionFromRule(rule) : undefined));

  async function handleSubmit({ transaction: tx, fee }: TransactionFormSubmission) {
    // 手續費是另一筆支出、要跟轉帳一起寫入，週期規則只有一個範本，放不下
    if (fee) throw new Error("週期轉帳不能帶手續費；手續費請另外設一條支出的週期交易");
    const next = ruleFromSubmission(
      tx,
      { frequency, interval, endDate: endDate || undefined },
      rule,
    );
    await source.saveRecurringRule(next);
    const { created } = await runDueRecurring(source, {
      today: todayISO(),
      primaryCurrency: appConfig.defaultCurrency,
    });
    onSaved(created);
  }

  return (
    <TransactionForm
      accounts={lists.accounts}
      categories={lists.categories}
      transaction={transaction}
      rateDefaults={lists.rateDefaults}
      onSubmit={handleSubmit}
      recurring={{
        dateLabel: rule ? "下一次" : "第一次",
        extraFields: (date) => (
          <RecurrenceFields
            date={date}
            frequency={frequency}
            interval={interval}
            endDate={endDate}
            onFrequency={setFrequency}
            onInterval={setIntervalCount}
            onEndDate={setEndDate}
          />
        ),
      }}
    />
  );
}

function RecurrenceFields({
  date,
  frequency,
  interval,
  endDate,
  onFrequency,
  onInterval,
  onEndDate,
}: {
  date: ISODate;
  frequency: RecurringFrequency;
  interval: number;
  endDate: ISODate | "";
  onFrequency: (f: RecurringFrequency) => void;
  onInterval: (n: number) => void;
  onEndDate: (d: ISODate | "") => void;
}) {
  const today = todayISO();
  return (
    <section aria-labelledby="recurring-frequency-label" className="space-y-3 border-t pt-4">
      <h3 id="recurring-frequency-label" className="text-sm font-medium">
        重複
      </h3>
      <div
        role="radiogroup"
        aria-labelledby="recurring-frequency-label"
        className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1"
      >
        {RECURRING_FREQUENCY_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={frequency === o.value}
            onClick={() => onFrequency(o.value)}
            className="h-9 rounded-md text-sm font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
          >
            {o.label}
          </button>
        ))}
      </div>

      {/* 間隔用加減鈕，不叫出系統鍵盤蓋住金額鍵盤 */}
      <div className="flex items-center gap-2 text-sm">
        <span>每</span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="間隔減一"
          disabled={interval <= 1}
          onClick={() => onInterval(Math.max(1, interval - 1))}
        >
          <Minus />
        </Button>
        <span className="w-6 text-center font-medium tabular-nums" aria-live="polite">
          {interval}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="間隔加一"
          disabled={interval >= RECURRING_INTERVAL_MAX}
          onClick={() => onInterval(Math.min(RECURRING_INTERVAL_MAX, interval + 1))}
        >
          <Plus />
        </Button>
        <span>{UNIT_LABEL[frequency]}一次</span>
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {describeRecurrence({ frequency, interval, nextDate: date })}
        {date < today && "・存檔後會立即補記到今天"}
      </p>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">結束日期</span>
        <span className="flex gap-1">
          <Input
            type="date"
            value={endDate}
            min={date}
            onChange={(e) => onEndDate(e.target.value)}
            className="h-10 w-[9.5rem] text-base"
          />
          {endDate ? (
            <button
              type="button"
              aria-label="清除結束日期"
              onClick={() => onEndDate("")}
              className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : (
            <span className="self-center text-xs text-muted-foreground">不填就一直重複</span>
          )}
        </span>
      </label>
    </section>
  );
}
