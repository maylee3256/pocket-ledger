"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Check, Hash, Plus, X } from "lucide-react";
import { Input } from "@/libs/design-system/components/input";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  findTagByName,
  nextTagSortOrder,
  normalizeTagName,
  TAG_NAME_MAX_LENGTH,
  validateTagName,
} from "@/project-library/dataTransfer/tags";
import type { ID, Tag } from "@/project-library/interface/ledger";

/**
 * 記帳表單的「標籤」欄位（T06）。跟 ProjectPicker 一樣自己讀標籤清單，表單只放一行。
 *
 * - 可複選，順序是點選的順序；再點一次取消。
 * - 「新增」在表單裡直接建標籤並選上，不必先跑去設定頁；同名（不分大小寫）就直接選既有的。
 * - 只列現有的標籤；刪除標籤時資料來源會一併從交易拿掉它（LedgerSource.deleteTag）。
 * - 新增時會叫出系統鍵盤：onTextFocus／onTextBlur 讓表單收起自訂數字鍵盤（同備註欄）。
 */
export function TagPicker({
  value,
  onChange,
  onTextFocus,
  onTextBlur,
}: {
  value: readonly ID[];
  onChange: (tagIds: ID[]) => void;
  onTextFocus?: () => void;
  onTextBlur?: () => void;
}) {
  const labelId = useId();
  const inputId = useId();
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [tags, setTags] = useState<Tag[]>();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    source
      .listTags()
      .then((list) => !cancelled && setTags(list))
      .catch((e: unknown) => console.error("讀取標籤失敗", e));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  if (!tags) return null;

  const toggle = (id: ID) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  function closeInput() {
    // 輸入框卸載時不一定會觸發 blur，主動通知表單把數字鍵盤換回來
    onTextBlur?.();
    setAdding(false);
    setName("");
    setError(undefined);
  }

  async function add() {
    if (!tags) return;
    const existing = findTagByName(tags, name);
    if (existing) {
      if (!value.includes(existing.id)) onChange([...value, existing.id]);
      closeInput();
      return;
    }
    const message = validateTagName(name, tags);
    if (message) return setError(message);
    const tag: Tag = {
      id: crypto.randomUUID(),
      name: normalizeTagName(name),
      sortOrder: nextTagSortOrder(tags),
    };
    try {
      await source.saveTag(tag);
      setTags([...tags, tag]);
      onChange([...value, tag.id]);
      closeInput();
      notifyChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "新增標籤失敗");
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter 不能送出整張記帳表單，改成新增這個標籤
    if (e.key === "Enter") {
      e.preventDefault();
      void add();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeInput();
    }
  }

  return (
    <div className="space-y-2">
      <h3 id={labelId} className="text-sm font-medium">
        標籤
      </h3>
      <div
        role="group"
        aria-labelledby={labelId}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
      >
        {tags.map((tag) => (
          <button
            key={tag.id}
            type="button"
            aria-pressed={value.includes(tag.id)}
            onClick={() => toggle(tag.id)}
            className={chipClass}
          >
            <Hash className="size-3.5 text-muted-foreground" aria-hidden />
            {tag.name}
          </button>
        ))}
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={`${chipClass} border-dashed text-muted-foreground`}
          >
            <Plus className="size-3.5" aria-hidden />
            {tags.length === 0 ? "新增標籤" : "新增"}
          </button>
        )}
      </div>
      {adding && (
        <div className="flex gap-1">
          <label htmlFor={inputId} className="sr-only">
            新標籤名稱
          </label>
          <Input
            id={inputId}
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            onKeyDown={handleKeyDown}
            onFocus={onTextFocus}
            onBlur={onTextBlur}
            placeholder="例如：報帳、旅行"
            maxLength={TAG_NAME_MAX_LENGTH + 2}
            enterKeyHint="done"
            autoComplete="off"
            className="h-10 min-w-0 flex-1 text-base"
          />
          <button
            type="button"
            aria-label="加入標籤"
            // 按下時不讓輸入框失焦，否則表單會先把「儲存」換回數字鍵盤（同備註欄的處理）
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void add()}
            className={iconButtonClass}
          >
            <Check className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="取消新增標籤"
            onClick={closeInput}
            className={iconButtonClass}
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
      {error && <p className="-mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}

const chipClass =
  "flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-medium";

const iconButtonClass =
  "flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent";
