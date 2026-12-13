"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, Pencil, ReceiptText } from "lucide-react";
import { PageHeader } from "@/components/Layout/PageHeader";
import { Money } from "@/components/Money/Money";
import { DailyTransactionList } from "@/components/TransactionList/DailyTransactionList";
import { Button } from "@/libs/design-system/components/button";
import { appConfig } from "@/project-library/config/appConfig";
import {
  useLedgerRevision,
  useLedgerSource,
} from "@/project-library/contexts/LedgerSourceProvider";
import { sumIncomeExpenseInBase } from "@/project-library/dataTransfer/currency";
import { groupTransactionsByDay } from "@/project-library/dataTransfer/dailyGroups";
import {
  formatProjectPeriod,
  summarizeProject,
  type ProjectSummary,
} from "@/project-library/dataTransfer/projects";
import type {
  Account,
  Category,
  ID,
  Project,
  Transaction,
} from "@/project-library/interface/ledger";
import { ProjectFormDialog } from "../../_components/ProjectFormDialog";
import { ProjectReportSection } from "./ProjectReportSection";

/**
 * 一個專案頁要用的資料，查一次、分給各區塊。R05 專案報表的分類分布、時間分布
 * 也吃同一份資料（transactions 已是這個專案的全部交易、新的在前；加總用 sumIncomeExpenseInBase 換算主幣別）。
 */
export interface ProjectDetailData {
  project: Project;
  projects: Project[];
  transactions: Transaction[];
  summary: ProjectSummary;
  accountsById: ReadonlyMap<ID, Account>;
  categoriesById: ReadonlyMap<ID, Category>;
}

interface Loaded {
  id: ID;
  projects: Project[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
}

/**
 * 專案頁（X04）：/projects/detail?id=<專案 id>。上方總支出、總收入、筆數與期間，
 * 下方依日期列出所屬交易（點一下修改、左滑刪除，跟明細頁相同）。封存的專案照樣可看。
 *
 * 版面是由上而下的區塊（section）：要加新的區塊（R05 的分類分布、時間分布）時，
 * 寫一個吃 ProjectDetailData 的元件，放進下面 sections 的位置即可，不必改資料讀取。
 */
export function ProjectDetail() {
  const id = useSearchParams().get("id") ?? "";
  const { source } = useLedgerSource();
  const revision = useLedgerRevision();
  const [loaded, setLoaded] = useState<Loaded>();
  const [loadError, setLoadError] = useState<string>();
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    Promise.all([
      source.listProjects(),
      source.listAccounts(),
      source.listCategories(),
      source.listTransactions({ projectId: id }),
    ])
      .then(([projects, accounts, categories, transactions]) => {
        if (!cancelled) setLoaded({ id, projects, accounts, categories, transactions });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "讀取失敗");
      });
    return () => {
      cancelled = true;
    };
  }, [source, revision, id]);

  // 換專案時舊專案的資料不顯示，避免標題與內容對不上
  const current = loaded?.id === id ? loaded : undefined;
  const project = current?.projects.find((p) => p.id === id);

  if (loadError) {
    return (
      <DetailShell title="專案">
        <p role="alert" className="text-sm text-destructive">
          無法讀取專案：{loadError}
        </p>
      </DetailShell>
    );
  }

  if (!id || (current && !project)) {
    return (
      <DetailShell title="專案">
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
          <p className="text-sm text-muted-foreground">找不到這個專案，可能已被刪除或連結有誤。</p>
          <Button asChild variant="outline">
            <Link href="/projects">回專案列表</Link>
          </Button>
        </div>
      </DetailShell>
    );
  }

  if (!current || !project) return <DetailShell title="專案" />;

  const accountsById = new Map(current.accounts.map((a) => [a.id, a]));
  const data: ProjectDetailData = {
    project,
    projects: current.projects,
    transactions: current.transactions,
    summary: summarizeProject(project.id, current.transactions, {
      accountsById,
      primaryCurrency: appConfig.defaultCurrency,
    }),
    accountsById,
    categoriesById: new Map(current.categories.map((c) => [c.id, c])),
  };

  return (
    <DetailShell
      title={project.name}
      actions={
        <Button variant="ghost" size="icon" aria-label="編輯專案" onClick={() => setEditing(true)}>
          <Pencil />
        </Button>
      }
    >
      <ProjectSummarySection data={data} />
      {/* R05：分類支出、時間分布（總覽之下、交易列表之上） */}
      <ProjectReportSection data={data} />
      <ProjectTransactionsSection data={data} />

      {editing && (
        <ProjectFormDialog
          project={project}
          projects={current.projects}
          onClose={() => setEditing(false)}
        />
      )}
    </DetailShell>
  );
}

/** 頁首沿用子頁做法：右上角返回上一層（專案列表） */
function DetailShell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <>
            {actions}
            <Button variant="ghost" size="sm" asChild>
              <Link href="/projects">
                <ChevronLeft /> 專案
              </Link>
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-4">{children}</div>
    </>
  );
}

function ProjectSummarySection({ data }: { data: ProjectDetailData }) {
  const { project, summary } = data;
  const currency = appConfig.defaultCurrency;
  const period = formatProjectPeriod(project);
  const actual =
    summary.firstDate && summary.lastDate
      ? summary.firstDate === summary.lastDate
        ? summary.firstDate
        : `${summary.firstDate} – ${summary.lastDate}`
      : undefined;
  const notes = ["轉帳不計入收支"];
  if (summary.missingRateCount > 0) {
    notes.push(`${summary.missingRateCount} 筆外幣交易缺匯率未計入（點該筆補填匯率）`);
  }

  return (
    <section
      aria-label="專案總覽"
      className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4"
    >
      <div>
        <p className="text-xs text-muted-foreground">總支出{project.archived ? "・已封存" : ""}</p>
        <Money
          amount={summary.expense}
          currency={currency}
          tone="expense"
          className="block text-2xl font-semibold"
        />
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <SummaryItem label="總收入">
          <Money amount={summary.income} currency={currency} tone="income" />
        </SummaryItem>
        <SummaryItem label="結餘">
          <Money amount={summary.net} currency={currency} tone="signed" />
        </SummaryItem>
        <SummaryItem label="筆數">{summary.count} 筆</SummaryItem>
        <SummaryItem label="專案期間" className="col-span-3">
          {period ?? "未設定"}
        </SummaryItem>
        {actual && (
          <SummaryItem label="實際記帳日期" className="col-span-3">
            {actual}
          </SummaryItem>
        )}
      </dl>
      <p className="text-xs text-muted-foreground">{notes.join("・")}</p>
    </section>
  );
}

function SummaryItem({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function ProjectTransactionsSection({ data }: { data: ProjectDetailData }) {
  const { transactions, accountsById } = data;
  if (transactions.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-10 text-center">
        <ReceiptText className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">
          這個專案還沒有交易。記帳時在表單最下方選「{data.project.name}」。
        </p>
      </div>
    );
  }
  // 日小計跟總額同一條規則：換算主幣別（缺匯率不計入），轉帳不計入
  const groups = groupTransactionsByDay(
    transactions,
    undefined,
    (txs) => sumIncomeExpenseInBase(txs, accountsById, appConfig.defaultCurrency).summary,
  );
  // 專案常跨年或不在今年，日期標題不是全在今年就加年份
  const thisYear = String(new Date().getFullYear());
  const showYear = transactions.some((t) => !t.date.startsWith(thisYear));
  const projectsById = new Map(data.projects.map((p) => [p.id, p]));
  return (
    <section aria-label="專案交易" className="space-y-2">
      <h2 className="px-1 text-sm font-semibold">交易</h2>
      <DailyTransactionList
        groups={groups}
        accountsById={data.accountsById}
        categoriesById={data.categoriesById}
        projectsById={projectsById}
        showYear={showYear}
      />
    </section>
  );
}
