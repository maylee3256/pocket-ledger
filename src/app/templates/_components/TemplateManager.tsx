"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bookmark, Pencil, Trash2 } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { useOpenNewTransaction } from "@/components/Transaction/TransactionFormProvider";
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
  TEMPLATE_NAME_MAX_LENGTH,
  validateTemplateName,
} from "@/project-library/dataTransfer/transactionPrefill";
import { transactionTypeLabel } from "@/project-library/dataTransfer/transactions";
import type {
  Account,
  Category,
  ID,
  TransactionTemplate,
} from "@/project-library/interface/ledger";

interface Loaded {
  templates: TransactionTemplate[];
  accountsById: Map<ID, Account>;
  categoriesById: Map<ID, Category>;
}

/**
 * 記帳範本列表（T09）。範本在記帳表單上方「存成範本」建立；這裡點一列直接用它開記帳表單，
 * 鉛筆改名或刪除。刪除範本不影響任何交易。
 */
export function TemplateManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const openNew = useOpenNewTransaction();
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<TransactionTemplate | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listTemplates(), source.listAccounts(), source.listCategories()])
      .then(([templates, accounts, categories]) => {
        if (cancelled) return;
        setLoaded({
          templates,
          accountsById: new Map(accounts.map((a) => [a.id, a])),
          categoriesById: new Map(categories.map((c) => [c.id, c])),
        });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  /** 列上的說明：類型・分類（或轉出 → 轉入）・帳戶 */
  const describe = (t: TransactionTemplate) => {
    if (!loaded) return "";
    const { prefill } = t;
    const name = (id?: ID) => (id ? loaded.accountsById.get(id)?.name : undefined);
    const parts: (string | undefined)[] = [transactionTypeLabel(prefill.type)];
    if (prefill.type === "transfer") {
      parts.push([name(prefill.accountId), name(prefill.toAccountId)].filter(Boolean).join(" → "));
    } else {
      const category = prefill.categoryId
        ? loaded.categoriesById.get(prefill.categoryId)
        : undefined;
      parts.push(category?.name, name(prefill.accountId));
    }
    return parts.filter(Boolean).join("・");
  };

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        {"常記的交易（早餐、通勤、繳卡費）存成範本，記帳表單上方點一下就帶入，日期用今天。"}
        {"記帳時在表單上方按「存成範本」建立。"}
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取範本：{error}
        </p>
      )}

      {!loaded ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : loaded.templates.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <Bookmark className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">
            還沒有範本。按「＋」記帳時，在表單上方按「存成範本」。
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {loaded.templates.map((t) => {
            const currency = t.prefill.accountId
              ? loaded.accountsById.get(t.prefill.accountId)?.currency
              : undefined;
            return (
              <li key={t.id} className="flex items-center gap-1 pr-2">
                <button
                  type="button"
                  onClick={() => openNew(t.prefill)}
                  aria-label={`用範本「${t.name}」記一筆`}
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Bookmark className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{t.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{describe(t)}</span>
                  </span>
                  {t.prefill.amount !== undefined && currency ? (
                    <Money
                      amount={t.prefill.amount}
                      currency={currency}
                      tone={t.prefill.type === "transfer" ? "plain" : t.prefill.type}
                      className="shrink-0 text-sm"
                    />
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">金額另填</span>
                  )}
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`編輯「${t.name}」`}
                  onClick={() => setEditing(t)}
                >
                  <Pencil />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {editing && loaded && (
        <TemplateFormDialog
          key={editing.id}
          template={editing}
          templates={loaded.templates}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** 範本內容改在記帳表單裡重新存；這裡只改名與刪除 */
function TemplateFormDialog({
  template,
  templates,
  onClose,
}: {
  template: TransactionTemplate;
  templates: readonly TransactionTemplate[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const [name, setName] = useState(template.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
    const message = validateTemplateName(name, templates, template.id);
    if (message) return setError(message);
    void run(() => source.saveTemplate({ ...template, name: name.trim() }));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>編輯範本</DialogTitle>
          <DialogDescription>
            要改金額、分類等內容：用這個範本開記帳表單，改好後再「存成範本」，然後刪掉舊的。
          </DialogDescription>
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
              maxLength={TEMPLATE_NAME_MAX_LENGTH}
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

        <div className="space-y-2 border-t pt-4">
          <Button
            variant="destructive"
            size="lg"
            className="h-10 w-full"
            disabled={busy}
            onClick={() =>
              confirmDelete ? run(() => source.deleteTemplate(template.id)) : setConfirmDelete(true)
            }
          >
            <Trash2 /> {confirmDelete ? "確定刪除？再按一次" : "刪除"}
          </Button>
          <p className="text-xs text-muted-foreground">刪除範本不影響已記的交易。</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
