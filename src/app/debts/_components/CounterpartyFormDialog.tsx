"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore } from "lucide-react";
import { Button } from "@/libs/design-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/libs/design-system/components/dialog";
import { Input } from "@/libs/design-system/components/input";
import { newId } from "@/libs/shared-library/newId";
import { appConfig } from "@/project-library/config/appConfig";
import { useLedgerSource } from "@/project-library/contexts/LedgerSourceProvider";
import {
  ACCOUNT_CURRENCY_OPTIONS,
  isRegularAccount,
  nextSortOrder,
} from "@/project-library/dataTransfer/accounts";
import {
  COUNTERPARTY_NAME_MAX_LENGTH,
  newCounterparty,
  normalizeCounterpartyName,
  validateCounterparty,
} from "@/project-library/dataTransfer/debts";
import type { Account } from "@/project-library/interface/ledger";

const selectClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/30";

/**
 * 新增或編輯往來對象（X03）。新增時選幣別，之後不能改（已記的金額都是這個幣別）；
 * 編輯可改名、封存。對象沒有刪除：LedgerSource 沒有刪帳戶，封存後就不會出現在列表上方。
 * 幣別選單：主幣別、現有帳戶用到的幣別、帳戶表單的常用幣別。
 */
export function CounterpartyFormDialog({
  counterparty,
  accounts,
  onClose,
}: {
  /** 省略為新增 */
  counterparty?: Account;
  accounts: readonly Account[];
  onClose: () => void;
}) {
  const { source, notifyChanged } = useLedgerSource();
  const router = useRouter();
  const [name, setName] = useState(counterparty?.name ?? "");
  const [currency, setCurrency] = useState(counterparty?.currency ?? appConfig.defaultCurrency);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const currencies = [
    ...new Set([
      appConfig.defaultCurrency,
      ...accounts.filter(isRegularAccount).map((a) => a.currency),
      ...ACCOUNT_CURRENCY_OPTIONS,
    ]),
  ];

  async function save(account: Account) {
    setBusy(true);
    setError(null);
    try {
      validateCounterparty(account, accounts);
      await source.saveAccount(account);
      notifyChanged();
      onClose();
      if (!counterparty) router.push(`/debts/detail?id=${encodeURIComponent(account.id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void save(
      counterparty
        ? { ...counterparty, name: normalizeCounterpartyName(name) }
        : newCounterparty({ id: newId(), name, currency, sortOrder: nextSortOrder(accounts) }),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onOpenAutoFocus={(e) => counterparty && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{counterparty ? "編輯對象" : "新增對象"}</DialogTitle>
          <DialogDescription className="sr-only">往來對象的名稱與幣別</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">名稱</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={COUNTERPARTY_NAME_MAX_LENGTH}
              placeholder="例如：小明、公司報帳"
              className="h-10 text-base"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">幣別</span>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              disabled={!!counterparty}
              className={selectClass}
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <span className="block text-xs text-muted-foreground">
              {counterparty
                ? "幣別建立後不能改；其他幣別的往來請另建一個同名對象。"
                : "只能用同幣別的帳戶付款或收款。"}
            </span>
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

        {counterparty && (
          <div className="space-y-2 border-t pt-4">
            <Button
              variant="outline"
              size="lg"
              className="h-10 w-full"
              disabled={busy}
              onClick={() => save({ ...counterparty, archived: !counterparty.archived })}
            >
              {counterparty.archived ? (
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
              封存後移到列表最下方的「已封存」，往來紀錄不受影響。
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
