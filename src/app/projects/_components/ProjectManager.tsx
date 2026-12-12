"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, FolderKanban, Pencil, Plus } from "lucide-react";
import { Money } from "@/components/Money/Money";
import { Button } from "@/libs/design-system/components/button";
import { cn } from "@/libs/shared-library/utils";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import {
  formatProjectPeriod,
  summarizeProject,
  type ProjectSummary,
} from "@/project-library/dataTransfer/projects";
import type { ID, Project } from "@/project-library/interface/ledger";
import { ProjectFormDialog } from "./ProjectFormDialog";

interface Loaded {
  projects: Project[];
  summaries: Map<ID, ProjectSummary>;
}

/** 編輯的對象；"new" 是新增 */
type Editing = Project | "new" | null;

/**
 * 專案列表（X04）：未封存在上、封存的收在下面。點一列看專案收支（/projects/detail），
 * 右側鉛筆改名、改期間、封存或刪除。列上的支出與筆數跟專案頁同一個 summarizeProject。
 */
export function ProjectManager() {
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([source.listProjects(), source.listAccounts(), source.listTransactions()])
      .then(([projects, accounts, transactions]) => {
        if (cancelled) return;
        // 只留有標專案的交易，每個專案各掃一次也很快
        const tagged = transactions.filter((t) => t.projectId);
        const accountsById = new Map(accounts.map((a) => [a.id, a]));
        const primaryCurrency = appConfig.defaultCurrency;
        const summaries = new Map(
          projects.map((p) => [
            p.id,
            summarizeProject(p.id, tagged, { accountsById, primaryCurrency }),
          ]),
        );
        setLoaded({ projects, summaries });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, revision]);

  const active = loaded?.projects.filter((p) => !p.archived) ?? [];
  const archived = loaded?.projects.filter((p) => p.archived) ?? [];

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        把旅行、裝修這類跨分類的花費歸在一起。記帳時在表單最下方選專案。
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          無法讀取專案：{error}
        </p>
      )}

      {!loaded ? (
        !error && <p className="text-sm text-muted-foreground">載入中…</p>
      ) : loaded.projects.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <FolderKanban className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">還沒有專案</p>
        </div>
      ) : (
        <>
          {active.length > 0 && (
            <ProjectList
              label="進行中"
              projects={active}
              summaries={loaded.summaries}
              onEdit={setEditing}
            />
          )}
          {archived.length > 0 && (
            <ProjectList
              label="已封存"
              projects={archived}
              summaries={loaded.summaries}
              onEdit={setEditing}
            />
          )}
        </>
      )}

      <Button
        variant="outline"
        className="w-full"
        size="lg"
        disabled={!loaded}
        onClick={() => setEditing("new")}
      >
        <Plus /> 新增專案
      </Button>

      {editing && loaded && (
        <ProjectFormDialog
          // 換編輯對象時重建表單，欄位才會從新對象帶入
          key={editing === "new" ? "new" : editing.id}
          project={editing === "new" ? undefined : editing}
          projects={loaded.projects}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ProjectList({
  label,
  projects,
  summaries,
  onEdit,
}: {
  label: string;
  projects: readonly Project[];
  summaries: ReadonlyMap<ID, ProjectSummary>;
  onEdit: (project: Project) => void;
}) {
  return (
    <section aria-label={label} className="space-y-2">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">{label}</h2>
      <ul className="divide-y rounded-lg border">
        {projects.map((p) => {
          const summary = summaries.get(p.id);
          const period = formatProjectPeriod(p);
          return (
            <li key={p.id} className="flex items-center gap-1 pr-2">
              <Link
                href={`/projects/detail?id=${encodeURIComponent(p.id)}`}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate", p.archived && "text-muted-foreground")}>
                    {p.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[period, `${summary?.count ?? 0} 筆`].filter(Boolean).join("・")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className="block text-xs text-muted-foreground">支出</span>
                  <Money
                    amount={summary?.expense ?? 0}
                    currency={appConfig.defaultCurrency}
                    tone="expense"
                    className="font-medium"
                  />
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`編輯「${p.name}」`}
                onClick={() => onEdit(p)}
              >
                <Pencil />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
