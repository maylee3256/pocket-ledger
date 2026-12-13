"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Bookmark, BookmarkPlus, Check, X } from "lucide-react";
import { Input } from "@/libs/design-system/components/input";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  nextTemplateSortOrder,
  sanitizePrefill,
  TEMPLATE_NAME_MAX_LENGTH,
  validateTemplateName,
} from "@/project-library/dataTransfer/transactionPrefill";
import type {
  Project,
  Tag,
  TransactionPrefill,
  TransactionTemplate,
} from "@/project-library/interface/ledger";

interface Loaded {
  templates: TransactionTemplate[];
  projects: Project[];
  tags: Tag[];
}

/**
 * 記帳表單最上方的範本列（T09），只在新增時出現。
 * - 點範本：用它的內容覆蓋目前的草稿（日期今天、時間現在；規則見 transactionPrefill.ts）。
 * - 「存成範本」：把表單目前的內容（不含日期、時間、匯率）存成範本，名稱預設為備註或分類。
 * 自己讀範本、專案與標籤（帶入前拿掉封存的專案、已刪除的標籤），表單只放一行。
 */
export function TemplateBar({
  onApply,
  currentPrefill,
  suggestName,
  onTextFocus,
  onTextBlur,
}: {
  onApply: (prefill: TransactionPrefill) => void;
  /** 表單目前內容 → 初始值；金額算式寫錯時回 error */
  currentPrefill: () => { prefill: TransactionPrefill; error?: undefined } | { error: string };
  suggestName: (prefill: TransactionPrefill) => string;
  onTextFocus?: () => void;
  onTextBlur?: () => void;
}) {
  const inputId = useId();
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [saving, setSaving] = useState<TransactionPrefill>();
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listTemplates(), source.listProjects(), source.listTags()])
      .then(([templates, projects, tags]) => !cancelled && setLoaded({ templates, projects, tags }))
      .catch((e: unknown) => console.error("讀取範本失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  if (!loaded) return null;

  function startSaving() {
    const result = currentPrefill();
    if (result.error !== undefined) return setMessage({ text: result.error, error: true });
    setSaving(result.prefill);
    setName(suggestName(result.prefill));
    setMessage(undefined);
  }

  function closeInput() {
    // 輸入框卸載時不一定會觸發 blur，主動通知表單把數字鍵盤換回來
    onTextBlur?.();
    setSaving(undefined);
  }

  async function save() {
    if (!loaded || !saving) return;
    const error = validateTemplateName(name, loaded.templates);
    if (error) return setMessage({ text: error, error: true });
    const template: TransactionTemplate = {
      id: crypto.randomUUID(),
      name: name.trim(),
      sortOrder: nextTemplateSortOrder(loaded.templates),
      createdAt: Date.now(),
      prefill: saving,
    };
    try {
      await source.saveTemplate(template);
      setLoaded({ ...loaded, templates: [...loaded.templates, template] });
      closeInput();
      setMessage({ text: `已存成範本「${template.name}」，下次點它就能帶入` });
      notifyChanged();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "儲存範本失敗", error: true });
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter 不能送出整張記帳表單，改成存範本
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeInput();
    }
  }

  return (
    <div className="space-y-2">
      {!saving && (
        <div
          role="group"
          aria-label="記帳範本"
          className="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4"
        >
          {loaded.templates.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-label={`套用範本「${t.name}」`}
              onClick={() => {
                setMessage(undefined);
                onApply(sanitizePrefill(t.prefill, loaded));
              }}
              className={chipClass}
            >
              <Bookmark className="size-3.5 text-primary" aria-hidden />
              {t.name}
            </button>
          ))}
          <button
            type="button"
            onClick={startSaving}
            className={`${chipClass} border-dashed text-muted-foreground`}
          >
            <BookmarkPlus className="size-3.5" aria-hidden />
            存成範本
          </button>
        </div>
      )}
      {saving && (
        <div className="flex gap-1">
          <label htmlFor={inputId} className="sr-only">
            範本名稱
          </label>
          <Input
            id={inputId}
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setMessage(undefined);
            }}
            onKeyDown={handleKeyDown}
            onFocus={onTextFocus}
            onBlur={onTextBlur}
            placeholder="範本名稱"
            maxLength={TEMPLATE_NAME_MAX_LENGTH}
            enterKeyHint="done"
            autoComplete="off"
            className="h-9 min-w-0 flex-1 text-base"
          />
          <button
            type="button"
            aria-label="儲存範本"
            // 按下時不讓輸入框失焦，否則表單會先把「儲存」換回數字鍵盤（同備註欄的處理）
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void save()}
            className={iconButtonClass}
          >
            <Check className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="取消存成範本"
            onClick={closeInput}
            className={iconButtonClass}
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={message.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

const chipClass =
  "flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent";

const iconButtonClass =
  "flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent";
