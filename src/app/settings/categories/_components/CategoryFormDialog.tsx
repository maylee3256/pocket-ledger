"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Merge, Trash2 } from "lucide-react";
import { CategoryColorPicker } from "@/components/Category/CategoryColorPicker";
import { CategoryIconPicker } from "@/components/Category/CategoryIconPicker";
import { FALLBACK_CATEGORY_ICON } from "@/components/Category/categoryIcons";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  buildCategoryTree,
  CATEGORY_NAME_MAX_LENGTH,
  nextSortOrder,
  otherChildName,
  validateCategory,
} from "@/project-library/dataTransfer/categories";
import { categoryColor } from "@/project-library/dataTransfer/categoryColors";
import { categoryMergeTargets } from "@/project-library/dataTransfer/categoryMerge";
import type { Category, CategoryKind, ID } from "@/project-library/interface/ledger";

/** 編輯既有分類給 category；新增給 kind（與預設的 parentId） */
export type CategoryFormTarget =
  | { category: Category; kind?: undefined; parentId?: undefined }
  | { category?: undefined; kind: CategoryKind; parentId?: ID };

const fieldClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

/**
 * crypto.randomUUID 只在安全來源（https、localhost）可用；用 http 區網連到開發機測試 iPhone 時沒有，
 * 退回 getRandomValues（不限安全來源）。
 */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function CategoryFormDialog({
  target,
  categories,
  onClose,
}: {
  target: CategoryFormTarget;
  categories: Category[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const existing = target.category;
  const kind = existing?.kind ?? target.kind!;
  const [name, setName] = useState(existing?.name ?? "");
  const [icon, setIcon] = useState<string>(existing?.icon ?? FALLBACK_CATEGORY_ICON);
  const [color, setColor] = useState(existing?.color);
  const [parentId, setParentId] = useState<ID | "">(existing?.parentId ?? target.parentId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 合併：mergeOpen 展開區塊；mergeTo 選定目標；confirmMerge 二次確認
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTo, setMergeTo] = useState<ID | "">("");
  const [confirmMerge, setConfirmMerge] = useState(false);
  // null：還在查詢；新增時不需要查
  const [txCount, setTxCount] = useState<number | null>(existing ? null : 0);

  useEffect(() => {
    if (!existing) return;
    let cancelled = false;
    source.countCategoryTransactions(existing.id).then((n) => !cancelled && setTxCount(n));
    return () => {
      cancelled = true;
    };
  }, [source, existing]);

  // 改掛到某個主分類底下時，那個主分類自己原有的交易會被資料來源搬到「〇〇（其他）」，先查筆數提示使用者
  const joinsParent = parentId !== "" && parentId !== existing?.parentId;
  const [parentTx, setParentTx] = useState<{ id: ID; count: number } | null>(null);
  useEffect(() => {
    if (!joinsParent) return;
    let cancelled = false;
    source
      .countCategoryTransactions(parentId)
      .then((count) => !cancelled && setParentTx({ id: parentId, count }));
    return () => {
      cancelled = true;
    };
  }, [source, parentId, joinsParent]);
  const parentTxCount = joinsParent && parentTx?.id === parentId ? parentTx.count : 0;
  const selectedParent = categories.find((c) => c.id === parentId);

  const childCount = existing ? categories.filter((c) => c.parentId === existing.id).length : 0;
  // 可選的主分類：同 kind、本身是主分類、不是自己；封存的只在目前就是它時才列出
  const parentOptions = buildCategoryTree(categories, kind)
    .map((n) => n.category)
    .filter((c) => c.id !== existing?.id && (!c.archived || c.id === parentId));
  const kindLabel = kind === "expense" ? "支出" : "收入";
  const canDelete = existing !== undefined && txCount === 0 && childCount === 0;
  const mergeTargets = existing ? categoryMergeTargets(existing.id, categories) : [];
  const nameOf = (c: Category) => {
    const parent = c.parentId ? categories.find((p) => p.id === c.parentId) : undefined;
    return parent ? `${parent.name} › ${c.name}` : c.name;
  };
  const mergeTarget = mergeTargets.find((c) => c.id === mergeTo);

  async function run(action: () => Promise<void>) {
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
    void run(async () => {
      const nextParent = parentId || undefined;
      const draft: Category = {
        id: existing?.id ?? newId(),
        name: name.trim(),
        kind,
        icon,
        archived: existing?.archived ?? false,
        // 換到別的主分類（或改成主分類）時排到新同層的最後
        sortOrder:
          existing && existing.parentId === nextParent
            ? existing.sortOrder
            : nextSortOrder(categories, kind, nextParent),
      };
      if (nextParent) draft.parentId = nextParent;
      if (color) draft.color = color;
      validateCategory(draft, categories);
      await source.saveCategory(draft);
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        // 編輯時不自動聚焦名稱欄，iPhone 才不會一打開就跳出鍵盤蓋住圖示與按鈕
        onOpenAutoFocus={(e) => existing && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {existing ? "編輯分類" : parentId ? `新增${kindLabel}子分類` : `新增${kindLabel}主分類`}
          </DialogTitle>
          <DialogDescription className="sr-only">
            分類名稱、所屬主分類、顏色與圖示
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={CATEGORY_NAME_MAX_LENGTH}
              className="h-10"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">所屬主分類</span>
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              disabled={childCount > 0}
              className={fieldClass}
            >
              <option value="">無（作為主分類）</option>
              {parentOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.archived ? "（已封存）" : ""}
                </option>
              ))}
            </select>
            {childCount > 0 && (
              <span className="block text-xs text-muted-foreground">
                底下有 {childCount} 個子分類，不能改成子分類。
              </span>
            )}
            {parentTxCount > 0 && selectedParent && (
              <span className="block text-xs text-muted-foreground">
                「{selectedParent.name}」原有 {parentTxCount} 筆交易，存檔後會搬到子分類「
                {otherChildName(selectedParent.name)}」；有子分類的主分類不能直接記帳。
              </span>
            )}
          </label>

          <div className="space-y-1.5">
            <span className="text-sm font-medium">顏色</span>
            <CategoryColorPicker
              value={color}
              fallback={categoryColor(
                { id: existing?.id ?? "", name, kind, archived: false, sortOrder: 0 },
                categories.find((c) => c.id === parentId),
              )}
              // 還沒存檔的支出主分類沒有 id，預設色要存檔後才確定
              fallbackUnknown={!existing && kind === "expense" && !parentId}
              onChange={setColor}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-sm font-medium">圖示</span>
            <div className="max-h-52 overflow-y-auto rounded-lg">
              <CategoryIconPicker value={icon} onChange={setIcon} />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
            儲存
          </Button>
        </form>

        {existing && (
          <div className="space-y-2 border-t pt-4">
            <Button
              variant="outline"
              size="lg"
              className="h-10 w-full"
              disabled={busy}
              onClick={() =>
                run(() => source.saveCategory({ ...existing, archived: !existing.archived }))
              }
            >
              {existing.archived ? (
                <>
                  <ArchiveRestore /> 取消封存
                </>
              ) : (
                <>
                  <Archive /> 封存
                </>
              )}
            </Button>
            <p className="text-xs text-muted-foreground">
              {existing.archived
                ? "取消封存後會重新出現在記帳選單。"
                : childCount > 0
                  ? "封存後不會出現在記帳選單，底下的子分類也一併隱藏；舊交易與報表不受影響。"
                  : "封存後不會出現在記帳選單；舊交易與報表不受影響。"}
            </p>

            {!mergeOpen ? (
              <Button
                variant="outline"
                size="lg"
                className="h-10 w-full"
                disabled={busy}
                onClick={() => setMergeOpen(true)}
              >
                <Merge /> 合併到其他分類…
              </Button>
            ) : (
              <div className="space-y-2 rounded-lg border p-3">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">合併到</span>
                  <select
                    value={mergeTo}
                    onChange={(e) => {
                      setMergeTo(e.target.value);
                      setConfirmMerge(false);
                    }}
                    disabled={busy || mergeTargets.length === 0}
                    className={fieldClass}
                  >
                    <option value="">選擇目標分類</option>
                    {mergeTargets.map((c) => (
                      <option key={c.id} value={c.id}>
                        {nameOf(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="text-xs text-muted-foreground">
                  {mergeTargets.length === 0
                    ? childCount > 0
                      ? `沒有可合併的目標。底下有子分類時只能合併到其他未封存的${kindLabel}主分類。`
                      : `沒有其他未封存的${kindLabel}分類可以合併。`
                    : `「${existing.name}」的 ${txCount ?? "…"} 筆交易會改到${
                        mergeTarget ? `「${nameOf(mergeTarget)}」` : "目標分類"
                      }，${
                        childCount > 0 ? `${childCount} 個子分類搬到目標底下，` : ""
                      }然後封存「${existing.name}」。週期交易與預算也會改用目標分類。`}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="outline"
                    className="h-10"
                    disabled={busy}
                    onClick={() => {
                      setMergeOpen(false);
                      setMergeTo("");
                      setConfirmMerge(false);
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    variant={confirmMerge ? "destructive" : "default"}
                    className="h-10"
                    disabled={busy || !mergeTarget || txCount === null}
                    onClick={() =>
                      confirmMerge && mergeTarget
                        ? run(async () => {
                            await source.mergeCategory(existing.id, mergeTarget.id);
                          })
                        : setConfirmMerge(true)
                    }
                  >
                    {confirmMerge ? "確定合併？再按一次" : "合併"}
                  </Button>
                </div>
              </div>
            )}

            {txCount === null ? null : canDelete ? (
              <Button
                variant="destructive"
                size="lg"
                className="h-10 w-full"
                disabled={busy}
                onClick={() =>
                  confirmDelete
                    ? run(() => source.deleteCategory(existing.id))
                    : setConfirmDelete(true)
                }
              >
                <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {txCount > 0
                  ? `有 ${txCount} 筆交易使用這個分類，只能封存，不能刪除。`
                  : `底下還有 ${childCount} 個子分類，要先刪除或移走子分類才能刪除。`}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
