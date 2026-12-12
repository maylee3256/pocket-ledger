"use client";

import { useState } from "react";
import type { ID, Transaction } from "@/project-library/interface/ledger";

export interface TransactionSelection {
  /** 是否在選取模式 */
  active: boolean;
  /** 已選且仍在畫面上的交易 id */
  selectedIds: ReadonlySet<ID>;
  enter: () => void;
  exit: () => void;
  toggle: (tx: Transaction) => void;
  /** 這些全都選了就全部取消，否則全部選取（當日全選、整頁全選共用） */
  toggleMany: (txs: readonly Transaction[]) => void;
}

/**
 * L05 選取模式的狀態（首頁、搜尋頁共用）。
 * scopeKey 是目前列表的範圍（月份、搜尋條件）：範圍一變就清空選取，
 * 避免切到別的月份後，看不到的交易還被選著、一起被批次修改。
 * 已選的交易被刪掉或改到範圍外時，只算畫面上還在的（visible），不必另外同步。
 */
export function useTransactionSelection(
  scopeKey: string,
  visible: readonly Transaction[],
): TransactionSelection {
  const [active, setActive] = useState(false);
  const [picked, setPicked] = useState<{ key: string; ids: ReadonlySet<ID> }>({
    key: scopeKey,
    ids: new Set(),
  });

  const visibleIds = new Set(visible.map((t) => t.id));
  const current = picked.key === scopeKey ? picked.ids : new Set<ID>();
  const selectedIds: ReadonlySet<ID> = new Set([...current].filter((id) => visibleIds.has(id)));

  const update = (change: (ids: Set<ID>) => void) =>
    setPicked((prev) => {
      const ids = new Set(prev.key === scopeKey ? prev.ids : []);
      change(ids);
      return { key: scopeKey, ids };
    });

  return {
    active,
    selectedIds,
    enter: () => {
      setPicked({ key: scopeKey, ids: new Set() });
      setActive(true);
    },
    exit: () => {
      setActive(false);
      setPicked({ key: scopeKey, ids: new Set() });
    },
    toggle: (tx) =>
      update((ids) => {
        if (ids.has(tx.id)) ids.delete(tx.id);
        else ids.add(tx.id);
      }),
    toggleMany: (txs) => {
      const allSelected = txs.every((t) => selectedIds.has(t.id));
      update((ids) => {
        for (const t of txs) {
          if (allSelected) ids.delete(t.id);
          else ids.add(t.id);
        }
      });
    },
  };
}
