"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronRight, Hash, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  countTagTransactions,
  nextTagSortOrder,
  normalizeTagName,
  TAG_NAME_MAX_LENGTH,
  validateTagName,
} from "@/project-library/dataTransfer/tags";
import {
  DEFAULT_SEARCH_FILTERS,
  serializeSearchFilters,
} from "@/project-library/dataTransfer/transactionSearch";
import type { ID, Tag } from "@/project-library/interface/ledger";

interface Loaded {
  tags: Tag[];
  counts: Map<ID, number>;
}

/** 編輯的對象；"new" 是新增 */
type Editing = Tag | "new" | null;

/** 同 ProjectFormDialog：http 區網測試時沒有 crypto.randomUUID */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** 搜尋頁「全部期間 + 這個標籤」的網址，點標籤直接看貼了它的交易 */
function searchHref(tagId: ID) {
  const qs = serializeSearchFilters({
    ...DEFAULT_SEARCH_FILTERS,
    period: "custom",
    tagIds: [tagId],
  });
  return `/search?${qs}` as const;
}

/**
 * 標籤列表（T06）：依建立順序列出，每列顯示貼了幾筆；點一列到搜尋頁看那些交易，
 * 鉛筆改名或刪除。刪除會從所有交易拿掉這個標籤（交易本身不刪），所以刪除前註明筆數。
 */
export function TagManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listTags(), source.listTransactions()])
      .then(([tags, transactions]) => {
        if (cancelled) return;
        const tagged = transactions.filter((t) => t.tagIds);
        setLoaded({
          tags,
          counts: new Map(tags.map((t) => [t.id, countTagTransactions(t.id, tagged)])),
        });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        跨分類的標記，例如「報帳」「生日」。一筆交易可以貼好幾個，記帳時在表單的「標籤」欄選或新增；
        搜尋頁可依標籤篩選，報表頁有標籤排行。
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取標籤：{error}
        </p>
      )}

      {!loaded ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : loaded.tags.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <Hash className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有標籤</p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {loaded.tags.map((tag) => (
            <li key={tag.id} className="flex items-center gap-1 pr-2">
              <Link
                href={searchHref(tag.id)}
                className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Hash className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {loaded.counts.get(tag.id) ?? 0} 筆
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`編輯「${tag.name}」`}
                onClick={() => setEditing(tag)}
              >
                <Pencil />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setEditing("new")}
      >
        <Plus /> 新增標籤
      </Button>

      {editing && loaded && (
        <TagFormDialog
          key={editing === "new" ? "new" : editing.id}
          tag={editing === "new" ? undefined : editing}
          tags={loaded.tags}
          transactionCount={editing === "new" ? 0 : (loaded.counts.get(editing.id) ?? 0)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function TagFormDialog({
  tag,
  tags,
  transactionCount,
  onClose,
}: {
  /** 省略為新增 */
  tag?: Tag;
  tags: readonly Tag[];
  transactionCount: number;
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const [name, setName] = useState(tag?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      notifyChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const message = validateTagName(name, tags, tag?.id);
    if (message) return setError(message);
    void run(() =>
      source.saveTag({
        id: tag?.id ?? newId(),
        name: normalizeTagName(name),
        sortOrder: tag?.sortOrder ?? nextTagSortOrder(tags),
      }),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => tag && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{tag ? "編輯標籤" : "新增標籤"}</DialogTitle>
          <DialogDescription className="sr-only">標籤名稱</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              maxLength={TAG_NAME_MAX_LENGTH + 2}
              placeholder="例如：報帳、生日"
              className="h-10 text-base"
              required
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            儲存
          </Button>
        </form>

        {tag && (
          <div className="space-y-2 border-t pt-4">
            <Button
              variant="destructive"
              size="lg"
              className="h-10 w-full"
              disabled={busy}
              onClick={() =>
                confirmDelete ? run(() => source.deleteTag(tag.id)) : setConfirmDelete(true)
              }
            >
              <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除"}
            </Button>
            <p className="text-xs text-muted-foreground">
              {transactionCount > 0
                ? `有 ${transactionCount} 筆交易貼了這個標籤；刪除後只會拿掉標籤，交易保留。`
                : "沒有交易貼這個標籤。"}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
