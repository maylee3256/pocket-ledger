"use client";

import { useEffect, useState } from "react";
import { Plus, Wand2 } from "lucide-react";
import { FALLBACK_CATEGORY_ICON, isCategoryIconName } from "@/components/Category/categoryIcons";
import { useToast } from "@/components/Toast/ToastProvider";
import { Button } from "@/libs/design-system/components/button";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { buildCategoryTree, moveCategory } from "@/project-library/dataTransfer/categories";
import { assignMissingCategoryIcons } from "@/project-library/dataTransfer/categoryIconSuggestion";
import type { Category, CategoryKind, ID } from "@/project-library/interface/ledger";
import { CategoryFormDialog, type CategoryFormTarget } from "./CategoryFormDialog";
import { CategoryRow } from "./CategoryRow";

const KINDS: { value: CategoryKind; label: string }[] = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
];

/** 分類管理：支出／收入兩組，主分類與子分類的新增、修改、封存、排序 */
export function CategoryManager() {
  const { source, notifyChanged } = useLedgerSource();
  const revision = useLedgerRevision();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [kind, setKind] = useState<CategoryKind>("expense");
  const [target, setTarget] = useState<CategoryFormTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    source
      .listCategories()
      .then((list) => !cancelled && setCategories(list))
      .catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const tree = categories ? buildCategoryTree(categories, kind) : [];
  // 沒有圖示、圖示已不在清單內，或只是預設的「一般」（tag）都算還沒配
  const needsIcon = (c: Category) =>
    !isCategoryIconName(c.icon) || c.icon === FALLBACK_CATEGORY_ICON;
  const missingIconCount = categories?.filter(needsIcon).length ?? 0;
  const { show } = useToast();
  const [assigning, setAssigning] = useState(false);

  async function assignIcons() {
    if (!categories || assigning) return;
    setAssigning(true);
    try {
      const changed = assignMissingCategoryIcons(categories, needsIcon, "circle-ellipsis");
      await Promise.all(changed.map((c) => source.saveCategory(c)));
      show({ message: `已幫 ${changed.length} 個分類配好圖示，可再點分類個別修改` });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAssigning(false);
      notifyChanged();
    }
  }

  async function move(id: ID, direction: -1 | 1) {
    if (!categories) return;
    try {
      const changed = moveCategory(categories, id, direction);
      // 先更新畫面再寫入，連按時按鈕位置才跟得上
      setCategories(categories.map((c) => changed.find((x) => x.id === c.id) ?? c));
      await Promise.all(changed.map((c) => source.saveCategory(c)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      notifyChanged();
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="分類類型">
        {KINDS.map((k) => (
          <Button
            key={k.value}
            variant={kind === k.value ? "default" : "outline"}
            aria-pressed={kind === k.value}
            onClick={() => setKind(k.value)}
          >
            {k.label}
          </Button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {missingIconCount > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-dashed p-3">
          <p className="flex-1 text-sm text-muted-foreground">
            有 {missingIconCount} 個分類還沒有圖示
          </p>
          <Button size="sm" variant="outline" disabled={assigning} onClick={assignIcons}>
            <Wand2 /> 依名稱自動配
          </Button>
        </div>
      )}

      {categories === null ? (
        <p className="text-sm text-muted-foreground">載入中…</p>
      ) : tree.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          還沒有{kind === "expense" ? "支出" : "收入"}分類，點下方按鈕新增。
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {tree.map((node, i) => (
            <li key={node.category.id}>
              <CategoryRow
                category={node.category}
                isFirst={i === 0}
                isLast={i === tree.length - 1}
                onEdit={() => setTarget({ category: node.category })}
                onMove={(d) => move(node.category.id, d)}
                onAddChild={() => setTarget({ kind, parentId: node.category.id })}
              />
              {node.children.length > 0 && (
                <ul className="divide-y border-t">
                  {node.children.map((child, j) => (
                    <li key={child.id}>
                      <CategoryRow
                        category={child}
                        parent={node.category}
                        parentArchived={node.category.archived}
                        isFirst={j === 0}
                        isLast={j === node.children.length - 1}
                        onEdit={() => setTarget({ category: child })}
                        onMove={(d) => move(child.id, d)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={categories === null}
        onClick={() => setTarget({ kind })}
      >
        <Plus /> 新增{kind === "expense" ? "支出" : "收入"}主分類
      </Button>

      {target && categories && (
        <CategoryFormDialog
          // 換編輯對象時重建表單，欄位才會從新對象帶入
          key={target.category?.id ?? `new-${target.parentId ?? "root"}`}
          target={target}
          categories={categories}
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}
